/**
 * phase217_01_sl_ss_execution_lab_18m.mjs — PURE STRONG_LONG & STRONG_SHORT EXECUTION ABLATION LAB (18M Real-OI!)
 *
 * Strictly isolated. Zero edits to any live or locked file.
 * Reuses exact `evaluateToken()` + `tradePlan` on ALL clean Binance 18M USDT-M perps (2025-07-01 -> 2026-12-25)
 * with real 1h OI, whale, retail, funding, BTCUSDT loaded separately, honest k=48 warmup, 0.40% RT + 2% SL overshoot!
 *
 * Goal: find EVERY REAL execution improvement (entry limit, SL cap/ATR, NO-BE, hold horizon, trail,
 *       time-stop, MonV2/M5 cuts, and 1-rule root-cause fixes) directly for STRONG_LONG & STRONG_SHORT!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { scoreVanillaMonV2 } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowVanillaMl.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const OUT_DIR = path.join(ROOT, 'research/phase217_strong_long_short_execution_lab');
await fs.mkdir(OUT_DIR, { recursive: true });
const HOUR = 3_600_000, DAY = 86_400_000, M1 = 60_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const D0 = Date.UTC(2025, 6, 1), D1 = Date.UTC(2026, 11, 25);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
const eraOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const mp = new Map(); if (!Array.isArray(arr)) return [];
  for (const e of arr) {
    const rt = Array.isArray(e) ? +e[0] : +e?.time, rr = Array.isArray(e) ? +e[1] : +e?.rate;
    if (rt > 0 && Number.isFinite(rr)) mp.set(Math.round(rt / M1) * M1, rr);
  }
  return [...mp.entries()].sort((a, b) => a[0] - b[0]).map(([t, r]) => ({ t, r }));
}
function buildFundPref(fl) {
  const ts = new Float64Array(fl.length), pref = new Float64Array(fl.length + 1);
  for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; }
  return { ts, pref };
}
function ub(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
const fundSum = (fp, s, e) => (!fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]);
const lastFundAt = (fl, ts) => { let i = ub(fl.map((x) => x.t), ts) - 1; return { rate: i >= 0 ? fl[i].r : 0, prevRate: i >= 1 ? fl[i - 1].r : (i >= 0 ? fl[i].r : 0) }; };
function fastFundAt(fl, tsArr, ts) { const i = ub(tsArr, ts) - 1; return { rate: i >= 0 ? fl[i].r : 0, prevRate: i >= 1 ? fl[i - 1].r : (i >= 0 ? fl[i].r : 0) }; }
function agg1h(kl) {
  const mp = new Map();
  for (const r of kl) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

const t0 = Date.now();
const monModel = await readJson(path.join(ROOT, 'models/wallet_a_monitor_v2.json'));
const fngRaw = (await readJson(path.join(CACHE, 'frontier_data/fng.json')) || [])
  .filter((r) => Array.isArray(r) && r[1] !== null && r[1] !== undefined && r[1] !== '' && Number.isFinite(Number(r[1])));
const fngByD = new Map(); for (const [ts, v] of fngRaw) fngByD.set(Math.floor(Number(ts) / DAY) * DAY, Number(v));
const getFng = (ts) => { const d = Math.floor(ts / DAY) * DAY - DAY; return fngByD.has(d) ? fngByD.get(d) : null; };

const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) {
  for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
    if (!f.endsWith('.json')) continue;
    const s = f.replace('.json', '');
    if (!isExcludedResMomSymbol(s)) sSet.add(s);
  }
}
const syms = [...sSet].sort();
const cbs = new Map(); let btcPx = new Map();
const brMap = new Map();
const slCands = [], ssCands = [];

// Pass 1: Load BTCUSDT first (separately!) for btc4h/btc24 context
{
  const klArr = [];
  for (const [v] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m', 'BTCUSDT.json'));
    if (Array.isArray(k)) klArr.push(...k);
  }
  const bkl = agg1h(klArr);
  for (const r of bkl) btcPx.set(r[0], r[4]);
}

// Pass 2: Stream 1 coin at a time to build breadth map (<60 MB peak!)
for (const sym of syms) {
  if (sym === 'BTCUSDT') continue;
  const klArr = [];
  for (const [v] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`));
    if (Array.isArray(k)) klArr.push(...k);
  }
  if (klArr.length < 2000) continue;
  const kl = agg1h(klArr), px = new Map();
  for (const r of kl) px.set(r[0], r[4]);
  for (let k = 24; k < kl.length; k++) {
    const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
    const p24 = px.get(ts - DAY); if (!(p24 > 0)) continue;
    const ch = ((kl[k][4] - p24) / p24) * 100;
    let b = brMap.get(ts); if (!b) { b = { n: 0, up: 0, fl: 0 }; brMap.set(ts, b); }
    b.n++; if (ch > 0) b.up++; if (ch <= -8) b.fl++;
  }
}
const flAt = (ts) => { const b = brMap.get(ts); return b && b.n >= 20 ? (b.fl / b.n) * 100 : 33.3; };
const greenAt = (ts) => { const b = brMap.get(ts); return b && b.n >= 20 ? (b.up / b.n) * 100 : 36.5; };

// Pass 3: Stream 1 coin at a time — extract SL/SS signals AND store ONLY tiny needed data!
let loadedCount = 0;
for (const sym of syms) {
  if (sym === 'BTCUSDT') continue;
  const klArr = [], oi = {}, wh = {}, rt = {};
  for (const [v, ms] of VAULTS) {
    const [k, m] = await Promise.all([
      readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)),
      readJson(path.join(CACHE, v, ms, `${sym}.json`)),
    ]);
    if (Array.isArray(k)) klArr.push(...k);
    if (m?.oi1h) Object.assign(oi, m.oi1h);
    if (m?.whale1h) Object.assign(wh, m.whale1h);
    if (m?.retail1h) Object.assign(rt, m.retail1h);
  }
  if (klArr.length < 2000 || Object.keys(oi).length < 500) continue;
  loadedCount++;
  const kl = agg1h(klArr), px = new Map(), qvPref = new Float64Array(kl.length + 1);
  for (let k = 0; k < kl.length; k++) { px.set(kl[k][0], kl[k][4]); qvPref[k + 1] = qvPref[k] + (kl[k][6] || 0); }
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const fp = buildFundPref(fl);
  const last = {};
  const keepOi = new Map();
  let coinHits = 0;
  for (let k = 48; k < kl.length - 100; k++) {
    const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
    const cl = kl[k][4], p24 = px.get(ts - DAY), p48 = px.get(ts - 2 * DAY);
    if (!(cl > 0 && p24 > 0)) continue;
    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 24)];
    const chg24 = ((cl - p24) / p24) * 100;
    if (qv24 < 5e6 || Math.abs(chg24) < 8) continue;

    const mTs = ts - HOUR;
    const oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
    const oiChg4 = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : 0;
    let peakOi = oi0; for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (v > peakOi) peakOi = v; }
    let l4H = -Infinity, pH = -Infinity;
    for (let j = k - 3; j <= k; j++) if (kl[j][2] > l4H) l4H = kl[j][2];
    for (let j = k - 11; j <= k - 4; j++) if (kl[j][2] > pH) pH = kl[j][2];
    const oiDivBear = oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96;
    const whVal = +wh[mTs], rtVal = +rt[mTs];
    const topRatio = Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0;
    const { rate: fr, prevRate } = fastFundAt(fl, fp.ts, ts);
    const retailPct = Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50);

    const slc = new Array(49);
    for (let j = 0; j < 49; j++) { const b = kl[k - 48 + j]; slc[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 }; }
    const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
    const bNow = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0, b4 = btcPx.get(ts - 4 * HOUR) || 0;
    const btc24 = bNow > 0 && b24 > 0 ? ((bNow - b24) / b24) * 100 : 0;
    const btc4h = bNow > 0 && b4 > 0 ? ((bNow - b4) / b4) * 100 : 0;

    const ev = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: slc, fundingRate: fr, fundingVelocity: fr - prevRate, oiUsd: oi0 || 0, oiChangePct: oiChg4,
      oiDivergenceBearish: oiDivBear, topTraderLongShortRatio: topRatio, retailLongRatioPct: retailPct,
      spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false,
      liqFlushDetected: chg24 <= -14 && oiChg4 <= -8, btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: ts + HOUR
    });
    const code = ev.state?.code;
    if (code !== 'STRONG_LONG' && code !== 'STRONG_SHORT') continue;
    const tp = ev.tradePlan; if (!tp || !(tp.stopLoss > 0 && tp.tp1 > 0 && tp.tp2 > 0)) continue;
    if (last[code] !== undefined && ts - last[code] < 4 * HOUR) continue;
    last[code] = ts;

    const rawSl = Math.abs(cl - tp.stopLoss) / cl;
    const tp1D = Math.abs(tp.tp1 - cl) / cl;
    const tp2D = Math.abs(tp.tp2 - cl) / cl;
    if (!(rawSl > 0.002 && tp2D > 0.002)) continue;
    const dRet24 = p48 > 0 ? chg24 - ((p24 - p48) / p48) * 100 : NaN;
    const atrFrac = (ev.metrics?.volRegime?.atr || cl * 0.015) / cl;
    const rec = {
      sym, code, dir: code === 'STRONG_LONG' ? 1 : -1, sigTs: ts, eIdx: k + 1, eTs: kl[k + 1][0],
      qv24, frBps: fr * 10000, oiChg4, hasOi: oi0 > 0, retailPct, topRatio, conv: ev.convictionScore,
      chg24, dRet24, cvd, zScore: ev.metrics?.zScore || 0, btc4h, btc24,
      flPct: flAt(ts), greenBr: greenAt(ts), fng: getFng(ts),
      rawSl, tp1D, tp2D, atrFrac, quad: ev.quadrant?.code || 'UNK',
      inAirPocket: Boolean(ev.metrics?.volumeProfile?.inAirPocket),
      bosBear: Boolean(ev.metrics?.structure?.bosBearish),
      bosBull: Boolean(ev.metrics?.structure?.bosBullish),
      isSqueeze: Boolean(ev.metrics?.volRegime?.isSqueeze),
    };
    if (code === 'STRONG_LONG') slCands.push(rec); else ssCands.push(rec);
    coinHits++;
    // Store sparse oi ONLY inside [ts-6h, ts+100h] for M5 simulation
    for (let j = -6; j <= 100; j++) { const tk = ts + j * HOUR; if (oi[tk] !== undefined) keepOi.set(tk, +oi[tk]); }
  }
  if (coinHits > 0) cbs.set(sym, { sym, kl, px, oiObj: keepOi, fl, fp });
}
console.log(`Loaded ${loadedCount} coins (kept ${cbs.size} active) in ${((Date.now() - t0) / 1000).toFixed(1)}s | STRONG_LONG=${slCands.length} (${new Set(slCands.map((x) => x.sym)).size}c) | STRONG_SHORT=${ssCands.length} (${new Set(ssCands.map((x) => x.sym)).size}c)`);

// Save compact candidate lists for instant 1m parity follow-up
await fs.writeFile(path.join(OUT_DIR, 'r23_sl_ss_18m_cands.json'), JSON.stringify({ sl: slCands, ss: ssCands }));

// Exact hourly trade execution engine supporting ALL execution levers!
function simOne(c, cfg) {
  const coin = cbs.get(c.sym); if (!coin) return null;
  const {
    maxH = 8, useBe = true, capSl = 0, slAtrMult = 0, fixedSl = 0, fixedTp = 0, tpScale = 1,
    partialFrac = 0.5, trailAtr = 0, limPb = 0, limWaitH = 4, confirmUp = false,
    monThr = 0, useM5 = false, timeStopRedH = 0, invert = false,
    rtFeePct = 0.40, slSlip = 0.02,
  } = cfg;
  const isL = invert ? c.dir < 0 : c.dir > 0;
  let startIdx = c.eIdx;
  let ePx = coin.kl[startIdx]?.[1]; if (!(ePx > 0)) return null;
  let fee = rtFeePct;

  // Entry execution: pullback/bounce LIMIT order (maker fee 0.25% RT if filled!)
  if (limPb > 0) {
    const target = isL ? ePx * (1 - limPb) : ePx * (1 + limPb);
    let filled = -1;
    for (let w = 0; w < limWaitH; w++) {
      const b = coin.kl[startIdx + w]; if (!b) break;
      if (isL ? b[3] <= target : b[2] >= target) { filled = startIdx + w; break; }
    }
    if (filled < 0) return null;
    startIdx = filled;
    ePx = target;
    fee = Math.min(rtFeePct, 0.25); // realistic maker limit entry + taker exit
  } else if (confirmUp) {
    const b = coin.kl[startIdx]; if (!b) return null;
    if (isL ? !(b[4] > b[1]) : !(b[4] < b[1])) return null;
    startIdx = startIdx + 1; ePx = coin.kl[startIdx]?.[1]; if (!(ePx > 0)) return null;
  }
  const eTs = coin.kl[startIdx]?.[0]; if (!eTs) return null;

  let slD = fixedSl > 0 ? fixedSl : (slAtrMult > 0 ? c.atrFrac * slAtrMult : c.rawSl);
  const slCapped = capSl > 0 && slD > capSl;
  if (slCapped) slD = capSl;
  const tp1D = fixedTp > 0 ? fixedTp * 0.5 : c.tp1D * tpScale;
  const tp2D = fixedTp > 0 ? fixedTp : c.tp2D * tpScale;
  let stopPx = isL ? ePx * (1 - slD) : ePx * (1 + slD);
  const tp1Px = isL ? ePx * (1 + tp1D) : ePx * (1 - tp1D);
  const tp2Px = isL ? ePx * (1 + tp2D) : ePx * (1 - tp2D);
  const usePart = fixedTp === 0 && partialFrac > 0;

  let tp1Hit = false, mfe = 0, mae = 0, peakPx = ePx;
  for (let f = 0; f < maxH; f++) {
    const br = coin.kl[startIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], cl = br[4], ageH = f + 1;
    const fAcc = (isL ? -1 : 1) * fundSum(coin.fp, eTs, bts) * 100;
    const fEnd = (isL ? -1 : 1) * fundSum(coin.fp, eTs, bts + HOUR) * 100;

    // 1. SL first
    if (isL ? l <= stopPx : h >= stopPx) {
      const xp = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? (1 - slSlip) : (1 + slSlip));
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      const dir = tp1Hit && usePart ? partialFrac * (tp1D * 100) + (1 - partialFrac) * remR : remR;
      return { sym: c.sym, t: eTs, exitTs: bts + HOUR, era: eraOf(eTs), qv: c.qv24, dir, fund: fAcc, net: Math.max(-100, dir + fAcc - fee), rsn: tp1Hit ? 'BE_TRAIL' : 'SL', h: ageH, mfe, mae };
    }
    const hiR = ((isL ? (h - ePx) : (ePx - l)) / ePx) * 100;
    const loR = ((isL ? (l - ePx) : (ePx - h)) / ePx) * 100;
    if (hiR > mfe) { mfe = hiR; peakPx = isL ? h : l; }
    if (loR < mae) mae = loR;

    // 2. TP2
    if (isL ? h >= tp2Px : l <= tp2Px) {
      const dir = tp1Hit && usePart ? partialFrac * (tp1D * 100) + (1 - partialFrac) * (tp2D * 100) : tp2D * 100;
      return { sym: c.sym, t: eTs, exitTs: bts + HOUR, era: eraOf(eTs), qv: c.qv24, dir, fund: fAcc, net: dir + fAcc - fee, rsn: 'TP2', h: ageH, mfe, mae };
    }
    // 3. TP1 -> BE / TRAIL
    if (!tp1Hit && (usePart || useBe || trailAtr > 0) && (isL ? h >= tp1Px : l <= tp1Px)) {
      tp1Hit = true;
      if (useBe) stopPx = ePx;
    }
    if (tp1Hit && trailAtr > 0) {
      const candStop = isL ? peakPx * (1 - c.atrFrac * trailAtr) : peakPx * (1 + c.atrFrac * trailAtr);
      if (isL ? candStop > stopPx : candStop < stopPx) stopPx = candStop;
    }
    // 4. Time-stop underwater
    const curR = ((isL ? (cl - ePx) : (ePx - cl)) / ePx) * 100;
    if (timeStopRedH > 0 && ageH === timeStopRedH && !tp1Hit && curR < 0) {
      return { sym: c.sym, t: eTs, exitTs: bts + HOUR, era: eraOf(eTs), qv: c.qv24, dir: curR, fund: fEnd, net: curR + fEnd - fee, rsn: 'TSTOP', h: ageH, mfe, mae };
    }
    // 5. MonV2 / M5 cuts
    if (!tp1Hit && (monThr > 0 || useM5)) {
      if (monThr > 0 && ageH >= 1) {
        const slLeftPct = isL ? ((cl - stopPx) / ePx) * 100 : ((stopPx - cl) / ePx) * 100;
        const mon = scoreVanillaMonV2(monModel, { slDistPct: slD * 100, fracTime: clamp(ageH / maxH, 0, 1.5), slLeftPct, curR, mfe, flNow: flAt(bts), brNow: greenAt(bts) });
        if (mon.available && mon.prob >= monThr) {
          return { sym: c.sym, t: eTs, exitTs: bts + HOUR, era: eraOf(eTs), qv: c.qv24, dir: curR, fund: fEnd, net: Math.max(-100, curR + fEnd - fee), rsn: 'MON', h: ageH, mfe, mae };
        }
      }
      if (useM5 && ageH >= 4 && curR < -5) {
        const { rate } = fastFundAt(coin.fl, coin.fp.ts, bts);
        const frBps = rate * 10000;
        const mTs = bts - HOUR, mTs4 = mTs - 4 * HOUR;
        const o0 = +(coin.oiObj.get(mTs) || 0), o4 = +(coin.oiObj.get(mTs4) || 0), p0 = coin.px.get(mTs) || cl, p4 = coin.px.get(mTs4);
        const dOi4 = o0 > 0 && o4 > 0 && p0 > 0 && p4 > 0 ? ((o0 / p0) - (o4 / p4)) / (o4 / p4) * 100 : NaN;
        if ((isL ? frBps >= 2 : frBps <= -2) || (Number.isFinite(dOi4) && dOi4 <= -10)) {
          return { sym: c.sym, t: eTs, exitTs: bts + HOUR, era: eraOf(eTs), qv: c.qv24, dir: curR, fund: fEnd, net: Math.max(-100, curR + fEnd - fee), rsn: 'M5', h: ageH, mfe, mae };
        }
      }
    }
  }
  const endIdx = Math.min(coin.kl.length - 1, startIdx + maxH - 1);
  const bEnd = coin.kl[endIdx];
  const fEnd = (isL ? -1 : 1) * fundSum(coin.fp, eTs, bEnd[0] + HOUR) * 100;
  const remR = ((isL ? (bEnd[4] - ePx) : (ePx - bEnd[4])) / ePx) * 100;
  const dir = tp1Hit && usePart ? partialFrac * (tp1D * 100) + (1 - partialFrac) * remR : remR;
  return { sym: c.sym, t: eTs, exitTs: bEnd[0] + HOUR, era: eraOf(eTs), qv: c.qv24, dir, fund: fEnd, net: Math.max(-100, dir + fEnd - fee), rsn: 'TIME', h: endIdx - startIdx + 1, mfe, mae };
}

function evalSet(cands, cfg, filterFn = null) {
  const f = (filterFn ? cands.filter(filterFn) : cands).map((c) => simOne(c, cfg)).filter(Boolean);
  if (!f.length) return { n: 0 };
  const days = new Map(), cSum = new Map(), era = { H2_25: [], H1_26: [], H2_26: [] };
  for (const x of f) {
    const d = Math.floor(x.t / DAY); let b = days.get(d); if (!b) b = days.set(d, [0, 0]).get(d); b[0] += x.net; b[1]++;
    cSum.set(x.sym, (cSum.get(x.sym) || 0) + x.net);
    era[x.era].push(x.net);
  }
  const da = [...days.values()].map(([s, c]) => s / c);
  const dayT = da.length >= 2 && std(da) > 0 ? r2(mean(da) / (std(da) / Math.sqrt(da.length))) : null;
  const w = f.filter((x) => x.net > 0), l = f.filter((x) => x.net <= 0);
  const gW = w.reduce((s, x) => s + x.net, 0), gL = Math.abs(l.reduce((s, x) => s + x.net, 0));
  const rankedC = [...cSum.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  const pfSim = (drop = new Set()) => {
    const ord = f.filter((x) => !drop.has(x.sym)).sort((a, b) => a.t - b.t || b.qv - a.qv || a.sym.localeCompare(b.sym));
    let eq = 1000, peak = 1000, dd = 0, took = 0; const open = [], mMap = new Map();
    const closeTo = (lim) => { open.sort((a, b) => a.exitTs - b.exitTs); while (open.length && open[0].exitTs <= lim) { const c = open.shift(); eq += eq * 0.10 * (c.net / 100); mMap.set(new Date(c.exitTs).toISOString().slice(0, 7), (mMap.get(new Date(c.exitTs).toISOString().slice(0, 7)) || 0) + c.net * 0.10); if (eq > peak) peak = eq; dd = Math.max(dd, peak > 0 ? ((peak - eq) / peak) * 100 : 0); } };
    for (const tr of ord) { closeTo(tr.t); if (open.length >= 10 || open.some((p) => p.sym === tr.sym)) continue; open.push(tr); took++; }
    closeTo(Infinity);
    const mArr = [...mMap.values()]; const srm = mArr.length >= 3 && std(mArr) > 0 ? r2((mean(mArr) / std(mArr)) * Math.sqrt(12)) : null;
    return { n: took, eq: r2(eq), dd: r2(dd), srm };
  };
  return {
    n: f.length, coins: cSum.size, wr: r2((w.length / f.length) * 100), pf: gL > 0 ? r2(gW / gL) : 99,
    avg: r3(mean(f.map((x) => x.net))), dir: r3(mean(f.map((x) => x.dir))), fund: r3(mean(f.map((x) => x.fund))),
    dayT, pf10: pfSim(), ex10: pfSim(new Set(rankedC.slice(0, 10))),
    H2_25: era.H2_25.length ? r2(mean(era.H2_25)) : null, H1_26: era.H1_26.length ? r2(mean(era.H1_26)) : null, H2_26: era.H2_26.length ? r2(mean(era.H2_26)) : null,
  };
}

const EXEC_GRID = [
  ['BASE_8H_BE (#35)',     { maxH: 8,  useBe: true }],
  ['ML_8H_BE (#36)',       { maxH: 8,  useBe: true, capSl: 0.15, monThr: 0.55, useM5: true }],
  ['ML_24H_NOBE (#37)',    { maxH: 24, useBe: false, partialFrac: 0, capSl: 0.15, monThr: 0.55, useM5: true }],
  ['8H_NOBE',              { maxH: 8,  useBe: false, partialFrac: 0 }],
  ['24H_NOBE',             { maxH: 24, useBe: false, partialFrac: 0 }],
  ['48H_NOBE',             { maxH: 48, useBe: false, partialFrac: 0 }],
  ['72H_NOBE',             { maxH: 72, useBe: false, partialFrac: 0 }],
  ['96H_NOBE',             { maxH: 96, useBe: false, partialFrac: 0 }],
  ['48H_NOBE_SLCAP10',     { maxH: 48, useBe: false, partialFrac: 0, capSl: 0.10 }],
  ['48H_NOBE_SLCAP12',     { maxH: 48, useBe: false, partialFrac: 0, capSl: 0.12 }],
  ['48H_NOBE_SLCAP15',     { maxH: 48, useBe: false, partialFrac: 0, capSl: 0.15 }],
  ['48H_SL_ATR2',          { maxH: 48, useBe: false, partialFrac: 0, slAtrMult: 2.0, tpScale: 1.5 }],
  ['48H_SL_ATR3',          { maxH: 48, useBe: false, partialFrac: 0, slAtrMult: 3.0, tpScale: 1.5 }],
  ['48H_FIX_SL10_TP20',    { maxH: 48, useBe: false, partialFrac: 0, fixedSl: 0.10, fixedTp: 0.20 }],
  ['48H_FIX_SL12_TP25',    { maxH: 48, useBe: false, partialFrac: 0, fixedSl: 0.12, fixedTp: 0.25 }],
  ['72H_FIX_SL12_TP30',    { maxH: 72, useBe: false, partialFrac: 0, fixedSl: 0.12, fixedTp: 0.30 }],
  ['72H_FIX_SL15_TP30',    { maxH: 72, useBe: false, partialFrac: 0, fixedSl: 0.15, fixedTp: 0.30 }],
  ['48H_TRAIL_2ATR',       { maxH: 48, useBe: false, partialFrac: 0, trailAtr: 2.0 }],
  ['48H_PART33_NOBE',      { maxH: 48, useBe: false, partialFrac: 0.33 }],
  ['48H_MON55_ONLY',       { maxH: 48, useBe: false, partialFrac: 0, monThr: 0.55 }],
  ['48H_MON65_ONLY',       { maxH: 48, useBe: false, partialFrac: 0, monThr: 0.65 }],
  ['48H_MON75_ONLY',       { maxH: 48, useBe: false, partialFrac: 0, monThr: 0.75 }],
  ['48H_M5_ONLY',          { maxH: 48, useBe: false, partialFrac: 0, useM5: true }],
  ['48H_TSTOP_RED4H',      { maxH: 48, useBe: false, partialFrac: 0, timeStopRedH: 4 }],
  ['48H_TSTOP_RED8H',      { maxH: 48, useBe: false, partialFrac: 0, timeStopRedH: 8 }],
  ['48H_LIM_PB05 (4h)',    { maxH: 48, useBe: false, partialFrac: 0, limPb: 0.005, limWaitH: 4 }],
  ['48H_LIM_PB10 (4h)',    { maxH: 48, useBe: false, partialFrac: 0, limPb: 0.010, limWaitH: 4 }],
  ['48H_LIM_PB15 (4h)',    { maxH: 48, useBe: false, partialFrac: 0, limPb: 0.015, limWaitH: 4 }],
  ['48H_LIM_PB20 (4h)',    { maxH: 48, useBe: false, partialFrac: 0, limPb: 0.020, limWaitH: 4 }],
  ['48H_CONFIRM_1H',       { maxH: 48, useBe: false, partialFrac: 0, confirmUp: true }],
  ['INVERTED_8H',          { maxH: 8,  useBe: false, partialFrac: 0, invert: true }],
  ['INVERTED_24H',         { maxH: 24, useBe: false, partialFrac: 0, invert: true }],
  ['INVERTED_48H',         { maxH: 48, useBe: false, partialFrac: 0, invert: true }],
  ['INVERTED_48H_SL12TP25',{ maxH: 48, useBe: false, partialFrac: 0, fixedSl: 0.12, fixedTp: 0.25, invert: true }],
];

const allOut = { STRONG_LONG: { exec: {}, rules: {} }, STRONG_SHORT: { exec: {}, rules: {} } };
for (const [label, cands, rules] of [
  ['STRONG_LONG', slCands, [
    ['ALL', () => true],
    ['dRet24 < 0', (x) => Number.isFinite(x.dRet24) && x.dRet24 < 0],
    ['dRet24 >= 0', (x) => Number.isFinite(x.dRet24) && x.dRet24 >= 0],
    ['oiChg4 > 0', (x) => x.hasOi && x.oiChg4 > 0],
    ['oiChg4 <= 0', (x) => x.hasOi && x.oiChg4 <= 0],
    ['fr <= 0', (x) => x.frBps <= 0],
    ['fr > 0', (x) => x.frBps > 0],
    ['fr <= -2bp', (x) => x.frBps <= -2],
    ['zScore <= 1.5', (x) => x.zScore <= 1.5],
    ['zScore > 1.5', (x) => x.zScore > 1.5],
    ['sl <= 8%', (x) => x.rawSl <= 0.08],
    ['sl > 8%', (x) => x.rawSl > 0.08],
    ['btc4h >= -2%', (x) => x.btc4h >= -2],
    ['FNG >= 40', (x) => x.fng !== null && x.fng >= 40],
    ['FNG < 40', (x) => x.fng !== null && x.fng < 40],
    ['topRatio >= 1', (x) => x.topRatio >= 1],
    ['retail < 55', (x) => x.retailPct < 55],
    ['chg24 < 20', (x) => x.chg24 < 20],
    ['chg24 >= 20', (x) => x.chg24 >= 20],
  ]],
  ['STRONG_SHORT', ssCands, [
    ['ALL', () => true],
    ['NO SHORT_COV (oi>=0)', (x) => x.hasOi && x.oiChg4 >= 0],
    ['SHORT_COV (oi<0)', (x) => x.hasOi && x.oiChg4 < 0],
    ['zScore >= 0 (hi!)', (x) => x.zScore >= 0],
    ['zScore < 0 (low!)', (x) => x.zScore < 0],
    ['sl <= 10%', (x) => x.rawSl <= 0.10],
    ['sl <= 12%', (x) => x.rawSl <= 0.12],
    ['fr >= 0', (x) => x.frBps >= 0],
    ['fr < 0', (x) => x.frBps < 0],
    ['dRet24 < 0', (x) => Number.isFinite(x.dRet24) && x.dRet24 < 0],
    ['dRet24 >= 0', (x) => Number.isFinite(x.dRet24) && x.dRet24 >= 0],
    ['greenBr >= 25%', (x) => x.greenBr >= 25],
    ['FNG < 40', (x) => x.fng !== null && x.fng < 40],
    ['FNG >= 40', (x) => x.fng !== null && x.fng >= 40],
    ['btc4h <= 2%', (x) => x.btc4h <= 2],
    ['retail >= 55', (x) => x.retailPct >= 55],
    ['topRatio < 1', (x) => x.topRatio < 1],
    ['flPct < 20', (x) => x.flPct < 20],
    ['flPct >= 20', (x) => x.flPct >= 20],
  ]],
]) {
  console.log(`\n==================== ${label} EXECUTION ABLATION (n=${cands.length}, 0.40% RT + 2% SL) ====================`);
  for (const [name, cfg] of EXEC_GRID) {
    const s = evalSet(cands, cfg);
    allOut[label].exec[name] = s;
    console.log(`  ${name.padEnd(23)} | n=${String(s.n).padStart(4)} WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}%(d=${s.dir} f=${s.fund}) t=${String(s.dayT).padStart(5)} | $${s.pf10.eq}(DD${s.pf10.dd}%,SR${s.pf10.srm}) EX10=$${s.ex10.eq} | ${s.H2_25}/${s.H1_26}/${s.H2_26}`);
  }
  console.log(`\n--- ${label} SINGLE-RULE ROOT-CAUSE SPLIT (at 48H_FIX_SL12_TP25) ---`);
  for (const [rName, fn] of rules) {
    const s = evalSet(cands, { maxH: 48, useBe: false, partialFrac: 0, fixedSl: 0.12, fixedTp: 0.25 }, fn);
    allOut[label].rules[rName] = s;
    if (!s.n) { console.log(`  ${rName.padEnd(22)} | n=0`); continue; }
    console.log(`  ${rName.padEnd(22)} | n=${String(s.n).padStart(4)}(${String(s.coins).padStart(3)}c) WR=${String(s.wr).padStart(5)}% PF=${String(s.pf).padStart(4)} avg=${String(s.avg).padStart(6)}%(f=${s.fund}) t=${String(s.dayT).padStart(5)} | $${s.pf10.eq}(EX10=$${s.ex10.eq}) | ${s.H2_25}/${s.H1_26}/${s.H2_26}`);
  }
}

await fs.writeFile(path.join(OUT_DIR, 'r23_sl_ss_execution_lab.json'), JSON.stringify(allOut, null, 2) + '\n');
console.log(`\nSaved ${path.join(OUT_DIR, 'r23_sl_ss_execution_lab.json')}`);
