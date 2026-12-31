/**
 * forward_shadow_collector.mjs — Standalone Read-Only Public-Feed Paper Collector (Round 2 STRONG_LONG)
 *
 * HARD ISOLATION:
 *   - Writes ONLY inside research/vanilla_timing_lab/v2/forward_shadow/
 *   - NO API keys, NO real orders, NO public ports, NO Telegram alerts, NO writes to main/src/data/
 *   - Read-only public Binance USDT-M Futures endpoints (`fapi.binance.com`)
 *   - Verifies SHA-256 of frozen baseline modules before running
 *   - Honors `x-mbx-used-weight-1m`: sleeps >1500, aborts cycle (HOLD, never shrinks universe!) >1900
 *   - Zero synthetic backfill. Strictly closed 15m bars. Exact same-venue inputs.
 *
 * 3 PRE-FROZEN ARMS (identical inputs, 48h hold, SL 15%, 0.40% RT + 2.0% SL overshoot):
 *   1) CTRL_A_VANILLA_15M    — exact frozen evaluateToken() direct STRONG_LONG (4h cooldown)
 *   2) CHAL_1_DIP_FRNEG_BASE — fr<0, chg24<=-8%, ret4b<=-2*atrPct, clv>=0.65, rImb1>=15% (6h CD)
 *   3) CHAL_2_CONT_NOFR_38   — fr<0, chg24<=-5%, ret4b<=-1.5*atrPct, clv>=0.55, rImb1!=null,
 *                              flowShiftZ + dipZ + clvZ + oiBonus + flBonus >= 3.8 (6h CD)
 *
 * Usage:
 *   node forward_shadow_collector.mjs --once   # Run 1 closed-bar cycle and exit
 *   node forward_shadow_collector.mjs          # Daemon loop at :00/:15/:30/:45 + 12s UTC
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';
import {
  M1, M15, HOUR, DAY,
  clamp, r2, r3,
  closedPriorHourTs, createCausalEmitter,
} from '../v2_harness.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const SHADOW_DIR = path.join(LAB, 'v2/forward_shadow');
const STATE_FP = path.join(SHADOW_DIR, 'state.json');
const SIG_FP = path.join(SHADOW_DIR, 'signals.jsonl');
const TR_FP = path.join(SHADOW_DIR, 'trades.jsonl');
const CYC_FP = path.join(SHADOW_DIR, 'cycles.jsonl');

const BASE_URL = 'https://fapi.binance.com';
const WEIGHT_SLEEP = 1500;
const WEIGHT_ABORT = 1900;
const FEE_ONE_WAY = 0.0005;
const ENTRY_SLIP = 0.0015;
const EXIT_SLIP = 0.0015;
const SL_OVERSHOOT = 0.02;
const HOLD_MIN = 2880;
const SL_FRAC = 0.15;

export async function verifyFrozenIntegrity() {
  const manifest = JSON.parse(await fs.readFile(path.join(LAB, 'frozen_manifest.json'), 'utf8'));
  const check = new Set([
    'src/engine/stateMachine.js',
    'src/engine/microstructure.js',
    'src/config.js',
    'src/backtest/shadowWalletResMom.js',
  ]);
  for (const e of manifest.files) {
    if (!check.has(e.path)) continue;
    const h = crypto.createHash('sha256').update(await fs.readFile(path.join(ROOT, e.path))).digest('hex');
    if (h !== e.sha256) throw new Error(`FROZEN_HASH_MISMATCH: ${e.path}`);
  }
}

export function computeContinuousNoFrScore({ ret4b, atrPct, clv, takerShift, oiChg4, flPct }) {
  const flowShiftZ = takerShift !== null ? clamp(takerShift / 25, -2, 2) : 0;
  const dipZ = clamp((-ret4b / atrPct - 1.5) / 1.5, 0, 2);
  const clvZ = clamp((clv - 0.55) / 0.45, 0, 1);
  const oiBonus = oiChg4 !== null ? clamp(-oiChg4 / 6, -0.5, 1.5) : 0;
  const flBonus = flPct !== null ? clamp((flPct - 10) / 30, 0, 1.5) : 0;
  return flowShiftZ + dipZ + clvZ + oiBonus + flBonus;
}

export function evaluateClosedBarArms({
  sym, bars15, barCloseTs, fr, prevFr, oiMap, btc24, flPct, grBrPct, inScan18, qv24,
}) {
  // bars15: array of closed 15m rows [openTs, o, h, l, c, v, qv, tbv] ending at barCloseTs - M15
  const k = bars15.length - 1;
  if (k < 96) return { triggers: [], diag: null };
  const cur = bars15[k];
  const ts = cur[0];
  if (ts + M15 !== barCloseTs) return { triggers: [], diag: null };
  const p24Bar = bars15[k - 96];
  if (!p24Bar || p24Bar[0] !== ts - 96 * M15 || !(p24Bar[4] > 0)) return { triggers: [], diag: null };

  const [, , h, l, cl, v, , tbv] = cur;
  const chg24 = ((cl - p24Bar[4]) / p24Bar[4]) * 100;
  // ATR14
  let trSum = 0;
  for (let i = k - 13; i <= k; i++) {
    const b = bars15[i], pb = bars15[i - 1];
    trSum += Math.max(b[2] - b[3], Math.abs(b[2] - pb[4]), Math.abs(b[3] - pb[4]));
  }
  const atr = trSum / 14;
  const atrPct = cl > 0 && atr > 0 ? (atr / cl) * 100 : 1.5;
  const b4 = bars15[k - 4];
  const ret4b = b4 && b4[0] === ts - 4 * M15 && b4[4] > 0 ? ((cl - b4[4]) / b4[4]) * 100 : null;
  const clv = (h - l) > 1e-12 ? (cl - l) / (h - l) : 0.5;
  const rImb1 = v > 0 ? ((2 * tbv - v) / v) * 100 : null;
  let bv4 = 0, v4 = 0, c4 = 0;
  for (let j = k - 4; j <= k - 1; j++) { if (bars15[j][5] > 0) { bv4 += bars15[j][7]; v4 += bars15[j][5]; c4++; } }
  const takerShift = rImb1 !== null && c4 >= 2 && v4 > 0 ? rImb1 - ((2 * bv4 - v4) / v4) * 100 : null;

  const mTs = closedPriorHourTs(ts);
  const oi0 = oiMap && Number.isFinite(+oiMap[mTs]) && +oiMap[mTs] > 0 ? +oiMap[mTs] : null;
  const oi4 = oiMap && Number.isFinite(+oiMap[mTs - 4 * HOUR]) && +oiMap[mTs - 4 * HOUR] > 0 ? +oiMap[mTs - 4 * HOUR] : null;
  const oiChg4 = oi0 !== null && oi4 !== null ? ((oi0 - oi4) / oi4) * 100 : null;

  const missingFlags = [];
  if (oiChg4 === null) missingFlags.push('NO_OI');
  if (btc24 === null) missingFlags.push('NO_BTC');
  if (flPct === null) missingFlags.push('NO_BREADTH');
  if (fr === null) missingFlags.push('NO_FUNDING');

  const meta = {
    qv24: Math.round(qv24), atrPct: r2(atrPct), chg24: r2(chg24),
    btc24: r2(btc24), flPct: r2(flPct), grBrPct: r2(grBrPct),
    frBps: fr !== null ? r2(fr * 10000) : null, oiChg4: r2(oiChg4),
    rImb1: r2(rImb1), takerShift: r2(takerShift), clv: r3(clv), ret4b: r2(ret4b), inScan18,
  };

  const triggers = [];
  // Arm 2: CHAL_1_DIP_FRNEG_BASE
  if (fr !== null && fr < 0 && chg24 <= -8 && ret4b !== null && ret4b <= -2 * atrPct && clv >= 0.65 && rImb1 !== null && rImb1 >= 15) {
    triggers.push({
      armId: 'CHAL_1_DIP_FRNEG_BASE', cdMs: 6 * HOUR, score: r2(rImb1), missingFlags,
      meta: { ...meta, obs_A2_FL25_OIF: Boolean(flPct !== null && flPct >= 25 && oiChg4 !== null && oiChg4 <= -2) },
    });
  }
  // Arm 3: CHAL_2_CONT_NOFR_38
  if (fr !== null && fr < 0 && chg24 <= -5 && ret4b !== null && ret4b <= -1.5 * atrPct && clv >= 0.55 && rImb1 !== null) {
    const scoreNoFr = computeContinuousNoFrScore({ ret4b, atrPct, clv, takerShift, oiChg4, flPct });
    if (scoreNoFr >= 3.8) {
      const negFrZ = clamp(Math.log1p(Math.abs(fr * 10000)) / 2.5, 0, 2);
      triggers.push({
        armId: 'CHAL_2_CONT_NOFR_38', cdMs: 6 * HOUR, score: r3(scoreNoFr), missingFlags,
        meta: { ...meta, obs_contScoreWithFr: r3(scoreNoFr + negFrZ), obs_ge45WithFr: scoreNoFr + negFrZ >= 4.5, obs_ge42NoFr: scoreNoFr >= 4.2 },
      });
    }
  }
  // Arm 1: CTRL_A_VANILLA_15M (exact frozen evaluateToken direct STRONG_LONG)
  if (Math.abs(chg24) >= 8 && k >= 59) {
    const s15 = new Array(60);
    for (let j = 0; j < 60; j++) {
      const b = bars15[k - 59 + j];
      s15[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] };
    }
    const cvd15 = computeCandleCVDProxy(s15, 12).normalizedSlope;
    let peakOi = oi0 ?? 0;
    if (oi0 !== null && oiMap) for (let j = 3; j <= 12; j++) { const ov = +oiMap[mTs - j * HOUR]; if (Number.isFinite(ov) && ov > peakOi) peakOi = ov; }
    let l4H = -Infinity, pH = -Infinity;
    for (let j = k - 15; j <= k; j++) if (bars15[j][2] > l4H) l4H = bars15[j][2];
    for (let j = k - 47; j <= k - 16; j++) if (bars15[j][2] > pH) pH = bars15[j][2];
    const oiDiv = oi0 !== null && l4H > pH && oi0 < peakOi * 0.96;
    const frEff = fr ?? 0;
    const retEff = frEff > 0.0003 ? 67 : frEff < -0.001 ? 34 : 50;
    const ev15 = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: s15, fundingRate: frEff, fundingVelocity: fr !== null && prevFr !== null ? fr - prevFr : 0,
      oiUsd: oi0 ?? 0, oiChangePct: oiChg4 ?? 0, oiDivergenceBearish: oiDiv,
      topTraderLongShortRatio: 1.0, retailLongRatioPct: retEff,
      spotCvdSlope: cvd15, perpCvdSlope: cvd15, hasOnChainData: false,
      liqFlushDetected: oiChg4 !== null && chg24 <= -14 && oiChg4 <= -8,
      btcRelativeStrengthPct: btc24 !== null ? chg24 - btc24 : 0, evaluatedAtMs: barCloseTs,
    });
    if (ev15.state.code === 'STRONG_LONG') {
      triggers.push({
        armId: 'CTRL_A_VANILLA_15M', cdMs: 4 * HOUR, score: r2(ev15.longScore), missingFlags,
        meta: { ...meta, stateReason: ev15.state.reason || null, quadrant: ev15.quadrant?.code || null },
      });
    }
  }
  return { triggers, diag: meta };
}

let lastWeight = 0;
let peakCycleWeight = 0;
async function apiGet(ep) {
  if (lastWeight >= WEIGHT_SLEEP && lastWeight < WEIGHT_ABORT) {
    const msLeft = 60_000 - (Date.now() % 60_000) + 1500;
    await new Promise((r) => setTimeout(r, Math.min(msLeft, 65_000)));
  }
  const resp = await fetch(BASE_URL + ep, { signal: AbortSignal.timeout(10_000) });
  const wh = resp.headers.get('x-mbx-used-weight-1m');
  const w = wh !== null && wh !== '' ? Number(wh) : NaN;
  if (Number.isFinite(w)) {
    lastWeight = w;
    if (w > peakCycleWeight) peakCycleWeight = w;
  }
  if (Number.isFinite(w) && (w >= WEIGHT_ABORT) || resp.status === 429 || resp.status === 418) {
    const err = new Error(`RATE_BUDGET_HOLD weight=${w} status=${resp.status}`);
    err.code = 'RATE_BUDGET_HOLD';
    throw err;
  }
  if (!resp.ok) throw new Error(`HTTP ${resp.status} on ${ep}`);
  return resp.json();
}

async function mapConc(items, conc, fn) {
  const res = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(conc, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      res[i] = await fn(items[i], i);
      await new Promise((r) => setTimeout(r, 90)); // gentle pacing
    }
  });
  await Promise.all(workers);
  return res;
}

async function appendJsonl(fp, rows) {
  if (!rows.length) return;
  await fs.appendFile(fp, rows.map((x) => JSON.stringify(x)).join('\n') + '\n');
}

async function saveStateAtomic(state) {
  const tmp = STATE_FP + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(state, null, 2));
  await fs.rename(tmp, STATE_FP);
}

async function loadState() {
  try { return JSON.parse(await fs.readFile(STATE_FP, 'utf8')); }
  catch { return { lastProcessedCloseTs: 0, exchangeInfoTs: 0, validSyms: [], cooldowns: {}, prevFr: {}, openPositions: [], lastCycle: null }; }
}

const normK15 = (raw) => raw
  .map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5], +r[7], +r[9]])
  .filter((r) => r[0] > 0 && r[4] > 0);

const klineCache = new Map(); // in-memory rolling 15m cache (limit=105 seed -> limit=6 steady-state, halves API weight!)
async function fetchSymbolBars15(sym, targetCloseTs) {
  const cached = klineCache.get(sym);
  const needSeed = !cached || cached.length < 100 || cached[cached.length - 1][0] + M15 < targetCloseTs - 4 * M15;
  const limit = needSeed ? 105 : 6;
  const k = await apiGet(`/fapi/v1/klines?symbol=${sym}&interval=15m&limit=${limit}`);
  const fresh = normK15(k).filter((b) => b[0] + M15 <= targetCloseTs);
  if (needSeed) {
    klineCache.set(sym, fresh);
    return fresh;
  }
  const mp = new Map(cached.map((b) => [b[0], b]));
  for (const b of fresh) mp.set(b[0], b);
  const merged = [...mp.values()].sort((a, b) => a[0] - b[0]).slice(-110);
  klineCache.set(sym, merged);
  return merged;
}

async function runCycle(state) {
  const cycStart = Date.now();
  peakCycleWeight = 0;
  const targetCloseTs = Math.floor(Date.now() / M15) * M15;
  if (targetCloseTs <= state.lastProcessedCloseTs) {
    return { skipped: true, reason: 'ALREADY_PROCESSED', targetCloseTs };
  }

  // Refresh exchangeInfo every 6h
  if (!state.validSyms.length || Date.now() - state.exchangeInfoTs > 6 * HOUR) {
    const info = await apiGet('/fapi/v1/exchangeInfo');
    state.validSyms = info.symbols
      .filter((s) => s.status === 'TRADING' && s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && s.symbol !== 'BTCUSDT' && !isExcludedResMomSymbol(s.symbol))
      .map((s) => s.symbol)
      .sort();
    state.exchangeInfoTs = Date.now();
  }

  // Single-call snapshots for universe liquidity & funding
  const [tickers, premIdx, btcRaw] = await Promise.all([
    apiGet('/fapi/v1/ticker/24hr'),
    apiGet('/fapi/v1/premiumIndex'),
    apiGet('/fapi/v1/klines?symbol=BTCUSDT&interval=15m&limit=105'),
  ]);
  const qvMap = new Map(tickers.map((t) => [t.symbol, +t.quoteVolume]));
  const frMap = new Map(premIdx.map((p) => [p.symbol, Number.isFinite(+p.lastFundingRate) ? +p.lastFundingRate : null]));

  const btcBars = normK15(btcRaw).filter((b) => b[0] + M15 <= targetCloseTs);
  let btc24 = null;
  if (btcBars.length >= 97 && btcBars[btcBars.length - 1][0] + M15 === targetCloseTs) {
    const bn = btcBars[btcBars.length - 1], b0 = btcBars[btcBars.length - 97];
    if (b0[0] === bn[0] - 96 * M15 && b0[4] > 0) btc24 = ((bn[4] - b0[4]) / b0[4]) * 100;
  }

  // Full clean qv24 >= $5M universe (NO silent shrinking!)
  const eligSyms = state.validSyms.filter((s) => (qvMap.get(s) || 0) >= 5e6);

  // Fetch closed 15m klines for full eligible universe (weight 1 steady-state with limit=6 cache, concurrency 3 + 90ms pacing!)
  const fetched = await mapConc(eligSyms, 3, async (sym) => {
    try {
      const bars = await fetchSymbolBars15(sym, targetCloseTs);
      if (bars.length < 97 || bars[bars.length - 1][0] + M15 !== targetCloseTs) return null;
      const cur = bars[bars.length - 1], p24 = bars[bars.length - 97];
      if (p24[0] !== cur[0] - 96 * M15 || !(p24[4] > 0)) return null;
      const chg24 = ((cur[4] - p24[4]) / p24[4]) * 100;
      let qv24 = 0; for (let i = bars.length - 96; i < bars.length; i++) qv24 += bars[i][6];
      if (qv24 < 5e6) return null;
      return { sym, bars, chg24, qv24 };
    } catch (e) {
      if (e.code === 'RATE_BUDGET_HOLD') throw e;
      return null;
    }
  });
  const okCoins = fetched.filter(Boolean);
  if (okCoins.length < 20) {
    throw new Error(`INSUFFICIENT_UNIVERSE_FETCH ok=${okCoins.length}/${eligSyms.length}`);
  }

  // Point-in-time eligible breadth & top-18 cutoff
  let brUp = 0, brFl = 0;
  const acList = [];
  for (const x of okCoins) {
    if (x.chg24 > 0) brUp++;
    if (x.chg24 <= -8) brFl++;
    if (Math.abs(x.chg24) >= 8) acList.push(Math.abs(x.chg24));
  }
  acList.sort((a, b) => b - a);
  const cut18 = acList.length >= 18 ? acList[17] : 0;
  const flPct = (brFl / okCoins.length) * 100;
  const grBrPct = (brUp / okCoins.length) * 100;

  // Fetch closed 1h OI ONLY for candidate coins that could possibly fire any arm!
  const cands = okCoins.filter((x) => {
    const fr = frMap.get(x.sym) ?? null;
    return Math.abs(x.chg24) >= 8 || (fr !== null && fr < 0 && x.chg24 <= -5);
  });
  const oiBySym = new Map();
  await mapConc(cands, 3, async (x) => {
    try {
      const rows = await apiGet(`/futures/data/openInterestHist?symbol=${x.sym}&period=1h&limit=16`);
      const mp = {};
      if (Array.isArray(rows)) for (const r of rows) {
        const ts = +r.timestamp, v = +r.sumOpenInterestValue;
        if (ts > 0 && Number.isFinite(v) && v > 0) mp[Math.floor(ts / HOUR) * HOUR] = v;
      }
      oiBySym.set(x.sym, mp);
    } catch (e) {
      if (e.code === 'RATE_BUDGET_HOLD') throw e;
    }
  });

  // Evaluate 3 pre-frozen arms causally + track cooldowns inside state.cooldowns
  const newSigs = [];
  const obsWallTs = Date.now();
  for (const x of cands) {
    const fr = frMap.get(x.sym) ?? null;
    const prevFr = state.prevFr[x.sym] ?? fr;
    const inScan18 = Math.abs(x.chg24) >= cut18;
    const { triggers } = evaluateClosedBarArms({
      sym: x.sym, bars15: x.bars, barCloseTs: targetCloseTs,
      fr, prevFr, oiMap: oiBySym.get(x.sym) || null,
      btc24, flPct, grBrPct, inScan18, qv24: x.qv24,
    });
    for (const tg of triggers) {
      const ck = `${tg.armId}::${x.sym}`;
      const prev = state.cooldowns[ck];
      if (prev !== undefined && targetCloseTs - prev < tg.cdMs) continue;
      state.cooldowns[ck] = targetCloseTs;
      const sig = {
        signalId: `${tg.armId}:${x.sym}:${targetCloseTs}`,
        armId: tg.armId, sym: x.sym, dir: 1,
        barCloseTs: targetCloseTs, observedWallTs: obsWallTs,
        obsLatencyMs: obsWallTs - targetCloseTs,
        execTs: targetCloseTs, score: tg.score,
        missingFlags: tg.missingFlags, meta: tg.meta,
        entryFillPx: null, status: 'PENDING_FILL',
      };
      newSigs.push(sig);
      state.openPositions.push({
        ...sig, qty: null, stopPx: null, lastCheckedTs: targetCloseTs - M1,
        exitTs: null, exitFillPx: null, reason: null, settledTs: [], fundingCashPerUnit: 0,
      });
    }
  }
  for (const [s, f] of frMap.entries()) if (f !== null) state.prevFr[s] = f;

  // Update open shadow positions on live 1m klines (SL first + exact markPriceKlines funding!)
  const closedTrades = [];
  const stillOpen = [];
  await mapConc(state.openPositions, 3, async (pos) => {
    try {
      const since = Math.max(pos.execTs, pos.lastCheckedTs + M1);
      const bars1 = await apiGet(`/fapi/v1/klines?symbol=${pos.sym}&interval=1m&startTime=${since}&limit=60`);
      const valid = (Array.isArray(bars1) ? bars1 : []).filter((r) => +r[0] + M1 <= Date.now()).sort((a, b) => +a[0] - +b[0]);
      if (pos.entryFillPx === null && valid.length && +valid[0][0] === pos.execTs) {
        const rawO = +valid[0][1];
        if (rawO > 0) {
          pos.rawEntryOpen = rawO;
          pos.entryFillPx = rawO * (1 + ENTRY_SLIP);
          pos.qty = 1 / pos.entryFillPx;
          pos.stopPx = pos.entryFillPx * (1 - SL_FRAC);
          pos.status = 'OPEN';
          pos.fillWallTs = Date.now();
        }
      }
      if (pos.entryFillPx !== null) {
        for (const r of valid) {
          const mt = +r[0], o = +r[1], l = +r[3], c = +r[4];
          if (mt < pos.execTs) continue;
          const mIdx = Math.floor((mt - pos.execTs) / M1);
          if (l <= pos.stopPx) {
            const gapFill = Math.min(pos.stopPx, o);
            pos.exitFillPx = gapFill * (1 - SL_OVERSHOOT - EXIT_SLIP);
            pos.exitTs = mt + M1; pos.reason = 'SL'; break;
          }
          if (mIdx >= HOLD_MIN - 1) {
            pos.exitFillPx = c * (1 - EXIT_SLIP);
            pos.exitTs = mt + M1; pos.reason = 'TIME'; break;
          }
          pos.lastCheckedTs = mt;
        }
      }
      if (pos.exitTs !== null) {
        // Fetch verified funding settlements & mark price for exact VERIFIED_MARK1M_FUNDING!
        const fRows = await apiGet(`/fapi/v1/fundingRate?symbol=${pos.sym}&startTime=${pos.execTs}&endTime=${pos.exitTs}&limit=20`);
        let fCash = 0, fEvs = 0, prov = 'NO_SETTLE_IN_HOLD';
        if (Array.isArray(fRows)) for (const fr of fRows) {
          const ft = +fr.fundingTime, rate = +fr.fundingRate;
          if (!(ft > pos.execTs && ft <= pos.exitTs) || !Number.isFinite(rate)) continue;
          const mpx = Number.isFinite(+fr.markPrice) && +fr.markPrice > 0 ? +fr.markPrice : pos.entryFillPx;
          fCash += -pos.qty * mpx * rate; fEvs++;
          prov = +fr.markPrice > 0 ? 'VERIFIED_EXCHANGE_MARK' : 'PROVISIONAL_ENTRY_PX';
        }
        const priceRet = (pos.exitFillPx - pos.entryFillPx) / pos.entryFillPx;
        const fee = FEE_ONE_WAY + (pos.exitFillPx / pos.entryFillPx) * FEE_ONE_WAY;
        closedTrades.push({
          signalId: pos.signalId, armId: pos.armId, sym: pos.sym,
          barCloseTs: pos.barCloseTs, execTs: pos.execTs, exitTs: pos.exitTs,
          obsLatencyMs: pos.obsLatencyMs, reason: pos.reason,
          rawEntryOpen: pos.rawEntryOpen, entryFillPx: r3(pos.entryFillPx), exitFillPx: r3(pos.exitFillPx),
          priceRetPct: r3(priceRet * 100), fundingPct: r3(fCash * 100), fundingEvents: fEvs, fundingProvenance: prov,
          feePct: r3(fee * 100), netPct: r3((priceRet + fCash - fee) * 100),
          missingFlags: pos.missingFlags, closedWallTs: Date.now(),
        });
      } else {
        stillOpen.push(pos);
      }
    } catch (e) {
      if (e.code === 'RATE_BUDGET_HOLD') throw e;
      stillOpen.push(pos);
    }
  });
  state.openPositions = stillOpen;
  state.lastProcessedCloseTs = targetCloseTs;

  const cycleRow = {
    barCloseTs: targetCloseTs,
    barCloseIso: new Date(targetCloseTs).toISOString(),
    wallMs: Date.now() - cycStart,
    usedWeight1m: lastWeight,
    peakCycleWeight1m: peakCycleWeight,
    universeTrading: state.validSyms.length,
    eligQv5M: eligSyms.length,
    fetchedOk: okCoins.length,
    candsCheckedOi: cands.length,
    btc24: r2(btc24), flPct: r2(flPct), grBrPct: r2(grBrPct),
    newSignals: newSigs.length,
    closedThisCycle: closedTrades.length,
    openTotal: stillOpen.length,
  };
  state.lastCycle = cycleRow;
  await appendJsonl(SIG_FP, newSigs);
  await appendJsonl(TR_FP, closedTrades);
  await appendJsonl(CYC_FP, [cycleRow]);
  await saveStateAtomic(state);
  return cycleRow;
}

async function main() {
  await fs.mkdir(SHADOW_DIR, { recursive: true });
  await verifyFrozenIntegrity();
  const once = process.argv.includes('--once');
  const state = await loadState();
  console.log(`[forward_shadow] Frozen hashes verified. Mode=${once ? 'ONCE' : 'DAEMON'}.`);

  const tick = async () => {
    try {
      const res = await runCycle(state);
      console.log(`[forward_shadow] ${new Date().toISOString()} CYCLE:`, JSON.stringify(res));
    } catch (e) {
      console.error(`[forward_shadow] ${new Date().toISOString()} ERROR:`, e.message);
      await appendJsonl(CYC_FP, [{ ts: new Date().toISOString(), error: e.message, usedWeight1m: lastWeight }]).catch(() => {});
    }
  };

  await tick();
  if (once) return;
  while (true) {
    const nextClose = (Math.floor(Date.now() / M15) + 1) * M15 + 12_000; // +12s after 15m bar close
    await new Promise((r) => setTimeout(r, Math.max(5_000, nextClose - Date.now())));
    await tick();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error('[forward_shadow] FATAL:', e); process.exit(1); });
}
