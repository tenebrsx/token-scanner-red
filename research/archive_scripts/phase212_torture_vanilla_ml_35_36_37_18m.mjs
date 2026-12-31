/**
 * PHASE 212 — EXACT 18M TORTURE TEST OF #35 (BLIND) vs #36 (8h MACHINE) vs #37 (24h MACHINE)
 *
 * ZERO edits to any live or locked file. Clean read-only evaluation of live `shadowVanillaMl.js` rules:
 *   - Universe: ALL clean 18M Binance USDT-M perps (2025-07-01 -> 2026-12-25) with real 1h OI, whale, retail & funding.
 *   - BTCUSDT loaded SEPARATELY (never passed through isExcludedResMomSymbol).
 *   - Exact live `evaluateToken()` + `tradePlan` (`hasOnChainData: false`, `minQv: $5M`, `|chg24| >= 8%`, `cvd12` proxy).
 *   - Includes REAL `STRONG_LONG` signals using real 1h OI (`oi1h`), whale (`whale1h`), retail (`retail1h`)!
 *   - Causal entry at k+1 open (`eTs = kl[k+1][0]`, `ePx = kl[k+1][1]`); OI/whale/retail strictly `ts - 1h` closed bar!
 *   - Funding strictly `fl.t > eTs`, timestamps deduped in Set.
 *   - Cost model: 0.40% RT fee+slip, 2.0% SL overshoot, SL checked BEFORE TP2 and TP1 (exact `shadowVanillaMl.js`).
 *   - Portfolio: $1,000 start, 10% slot x 1x, max 10 concurrent, deterministic `qv24` desc tie-break, hourly MTM DDc/DDw.
 *
 * Tests:
 *   1) Exact #35 vs #36 vs #37 + full ablation (SL_CAP_15, MonV2 [greenBr vs live 100-fl], M5_FLIP_CUT, 24h/48h NO-BE).
 *   2) Counterfactual `savedVsBlindPct` for every machine exit (MON_V2_CUT, M5_FLIP_CUT, SL_CAP_15).
 *   3) Per-state breakdown (STRONG_LONG, CAPITULATION_FLIP, FLIP_SHORT, STRONG_SHORT) + EXACT SIGN-INVERTED sim!
 *   4) Causal online Ridge(100) gate (matching `shadowVanillaMl.js` `mlBrain`, `exitTs <= curTs`).
 *   5) Torture (`k+2` delay, 5.0% SL overshoot, 0.60% RT), `EX-TOP-10-COINS` portfolio re-sim, `0.12%` RT parity,
 *      `2x/3x` leverage check, `H2_25 / H1_26 / H2_26` splits, `5,000`-path paired block bootstrap (`B=14d`), `DSR(500)`.
 *   6) Memory-safe streaming exact `1m` intrabar wick parity on #35, #36, #37!
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { scoreVanillaMonV2 } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowVanillaMl.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const HOUR = 3_600_000, DAY = 86_400_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const D0 = Date.UTC(2025, 6, 1), D1 = Date.UTC(2026, 11, 25);
const N_DAYS = Math.floor((D1 - D0) / DAY) + 1;
const ENTRY_STATES = new Set(['STRONG_LONG', 'CAPITULATION_FLIP', 'FLIP_SHORT', 'STRONG_SHORT']);

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((ac, x) => ac + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((ac, x) => ac + ((x - m) / s) ** 4, 0) / a.length : 3; };
const sigmoid = (z) => 1 / (1 + Math.exp(-clamp(z, -20, 20)));
const dayIdx = (ts) => Math.floor((ts - D0) / DAY);
const half18 = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
const ymFromTs = (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };

function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
function dsr(dailyRets, nTrials = 500) {
  const T = dailyRets.length, s = std(dailyRets);
  if (T < 30 || !(s > 0)) return 0;
  const srD = mean(dailyRets) / s, sk = skew(dailyRets), ku = kurt(dailyRets), g = 0.5772156649;
  const z = (n) => Math.max(0, Math.sqrt(2 * Math.log(n)) - (Math.log(Math.log(n)) + Math.log(4 * Math.PI)) / (2 * Math.sqrt(2 * Math.log(n))));
  const eMax = ((1 - g) * z(nTrials) + g * z(nTrials * Math.E)) / Math.sqrt(T);
  return normCdf((srD - eMax) * Math.sqrt(T - 1) / Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD)));
}
let rngSeed = 2122026;
const rnd = () => { rngSeed = (rngSeed * 1664525 + 1013904223) >>> 0; return rngSeed / 4294967296; };
function blockBoot(a, b, B = 5000, blockLen = 14) {
  const n = Math.min(a.length, b.length);
  const nBlk = Math.ceil(n / blockLen);
  let wEq = 0, wSr = 0;
  for (let i = 0; i < B; i++) {
    let sa = 0, sa2 = 0, sb = 0, sb2 = 0, la = 0, lb = 0, cnt = 0;
    for (let blk = 0; blk < nBlk; blk++) {
      const start = Math.floor(rnd() * Math.max(1, n - blockLen + 1));
      for (let j = 0; j < blockLen && cnt < n; j++, cnt++) {
        const ra = a[start + j], rb = b[start + j];
        sa += ra; sa2 += ra * ra; sb += rb; sb2 += rb * rb;
        la += Math.log(Math.max(1e-6, 1 + ra)); lb += Math.log(Math.max(1e-6, 1 + rb));
      }
    }
    if (la > lb) wEq++;
    const ma = sa / cnt, mb = sb / cnt;
    const sra = ma / Math.sqrt(Math.max(1e-12, sa2 / cnt - ma * ma));
    const srb = mb / Math.sqrt(Math.max(1e-12, sb2 / cnt - mb * mb));
    if (sra > srb) wSr++;
  }
  return { pEq: (wEq / B) * 100, pSr: (wSr / B) * 100 };
}

function fitRidge(X, y, lambda = 100) {
  if (X.length < 25) return null;
  const d = X[0].length;
  const A = Array.from({ length: d }, () => new Float64Array(d));
  const b = new Float64Array(d);
  for (let i = 0; i < X.length; i++) {
    const xi = X[i], yi = y[i];
    for (let r = 0; r < d; r++) {
      b[r] += xi[r] * yi;
      for (let c = 0; c < d; c++) A[r][c] += xi[r] * xi[c];
    }
  }
  for (let r = 1; r < d; r++) A[r][r] += lambda;
  const M = A.map((row, r) => [...row, b[r]]);
  for (let col = 0; col < d; col++) {
    let piv = col;
    for (let r = col + 1; r < d; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    [M[col], M[piv]] = [M[piv], M[col]];
    const pv = M[col][col];
    if (Math.abs(pv) < 1e-10) continue;
    for (let c = col; c <= d; c++) M[col][c] /= pv;
    for (let r = 0; r < d; r++) if (r !== col) { const f = M[r][col]; for (let c = col; c <= d; c++) M[r][c] -= f * M[col][c]; }
  }
  return M.map((row) => row[d]);
}
const dot = (w, x) => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i] * x[i]; return s; };

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function buildFundPrefix(fl) {
  const ts = new Float64Array(fl.length), pref = new Float64Array(fl.length + 1);
  for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; }
  return { ts, pref };
}
function upperBound(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
function fundSumStrict(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[upperBound(fp.ts, e)] - fp.pref[upperBound(fp.ts, s)]; }
function lastFundRateAt(fl, ts) {
  let lo = 0, hi = fl.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (fl[m].t <= ts) lo = m + 1; else hi = m; }
  const idx = lo - 1;
  return { rate: idx >= 0 ? fl[idx].r : 0, prevRate: idx >= 1 ? fl[idx - 1].r : (idx >= 0 ? fl[idx].r : 0) };
}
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

// 1. Load model + universe (BTCUSDT separately!)
const tStart = Date.now();
const monModel = await readJson(path.join(ROOT, 'models/wallet_a_monitor_v2.json'));
if (!monModel) throw new Error('Missing models/wallet_a_monitor_v2.json');

const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) {
  const dir = path.join(CACHE, v, 'klines15m');
  for (const f of await fs.readdir(dir)) {
    if (!f.endsWith('.json')) continue;
    const s = f.replace('.json', '');
    if (!isExcludedResMomSymbol(s)) sSet.add(s);
  }
}
const syms = [...sSet].sort();
const cbs = new Map(), loaded = [];
let btcCoin = null;
for (let i = 0; i < syms.length; i += 30) {
  const ch = await Promise.all(syms.slice(i, i + 30).map(async (sym) => {
    const klArr = [], oi = {}, wh = {}, rt = {};
    for (const [v, ms] of VAULTS) {
      const [k, m] = await Promise.all([
        readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)),
        readJson(path.join(CACHE, v, ms, `${sym}.json`))
      ]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h);
      if (m?.whale1h) Object.assign(wh, m.whale1h);
      if (m?.retail1h) Object.assign(rt, m.retail1h);
    }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map(), idxByTs = new Map(), qvPref = new Float64Array(kl.length + 1);
    for (let k = 0; k < kl.length; k++) {
      px.set(kl[k][0], kl[k][4]);
      idxByTs.set(kl[k][0], k);
      qvPref[k + 1] = qvPref[k] + (kl[k][6] || 0);
    }
    const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
    return { sym, kl, px, idxByTs, qvPref, oi, wh, rt, fl, fp: buildFundPrefix(fl) };
  }));
  for (const c of ch) {
    if (!c) continue;
    loaded.push(c);
    cbs.set(c.sym, c);
    if (c.sym === 'BTCUSDT') btcCoin = c;
  }
}
const btcPx = btcCoin ? btcCoin.px : new Map();
console.log(`Loaded ${loaded.length} coins (BTCUSDT present: ${Boolean(btcCoin)}, bars=${btcCoin?.kl.length || 0}) in ${((Date.now() - tStart) / 1000).toFixed(1)}s`);

// 2. Market breadth & flush rate (strictly across non-BTC clean universe, causal at closed bar ts)
const brMap = new Map();
for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  for (let k = 24; k < coin.kl.length; k++) {
    const ts = coin.kl[k][0]; if (ts < D0 || ts > D1) continue;
    const p24 = coin.px.get(ts - DAY); if (!(p24 > 0)) continue;
    const ch = ((coin.kl[k][4] - p24) / p24) * 100;
    let b = brMap.get(ts); if (!b) { b = { n: 0, up: 0, fl: 0 }; brMap.set(ts, b); }
    b.n++; if (ch > 0) b.up++; if (ch <= -8) b.fl++;
  }
}
const flAt = (ts) => { const b = brMap.get(ts); return b && b.n >= 20 ? (b.fl / b.n) * 100 : 33.3; };
const greenBrAt = (ts) => { const b = brMap.get(ts); return b && b.n >= 20 ? (b.up / b.n) * 100 : 36.5; };

// 3. Extract ALL exact evaluateToken() Wallet A signals using REAL 1h OI + whale + retail!
// Honest k=48 warmup; 4h per-(sym,state) dedup so 8h/24h/48h sims can each execute cleanly.
const tScan = Date.now();
const cands = [];
const stateCounts = {};
let evalCalls = 0, skippedMinChg = 0, skippedZeroOi = 0;

for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, px, qvPref, oi, wh, rt, fl } = coin;
  const lastByState = {};
  for (let k = 48; k < kl.length - 50; k++) {
    const ts = kl[k][0];
    if (ts < D0 || ts > D1) continue;
    const cl = kl[k][4];
    const p24 = px.get(ts - DAY);
    if (!(cl > 0 && p24 > 0)) continue;
    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 24)];
    const chg24 = ((cl - p24) / p24) * 100;
    if (qv24 < 5e6) continue;
    if (Math.abs(chg24) < 8) { skippedMinChg++; continue; }

    // Strictly causal closed 1h metrics (`ts - HOUR`)
    const mTs = ts - HOUR;
    const oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
    if (!(oi0 > 0)) skippedZeroOi++;
    const oiChg4Usd = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : 0;
    let peakOi = oi0;
    for (let j = 3; j <= 12; j++) {
      const v = +oi[mTs - j * HOUR];
      if (v > peakOi) peakOi = v;
    }
    let last4High = -Infinity, prevHigh = -Infinity;
    for (let j = k - 3; j <= k; j++) if (kl[j][2] > last4High) last4High = kl[j][2];
    for (let j = k - 11; j <= k - 4; j++) if (kl[j][2] > prevHigh) prevHigh = kl[j][2];
    const oiDivBear = oi0 > 0 && last4High > prevHigh && oi0 < peakOi * 0.96;

    const whVal = +wh[mTs];
    const rtVal = +rt[mTs];
    const topRatio = Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0;
    const { rate: fr, prevRate } = lastFundRateAt(fl, ts);
    const retailPct = Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100
      ? rtVal
      : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50);
    const fVel = fr - prevRate;

    const slc = new Array(49);
    for (let j = 0; j < 49; j++) {
      const b = kl[k - 48 + j];
      slc[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 };
    }
    const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
    const bNow = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0;
    const btc24 = bNow > 0 && b24 > 0 ? ((bNow - b24) / b24) * 100 : 0;

    evalCalls++;
    const ev = evaluateToken({
      symbol: sym,
      exchange: 'BINANCE',
      price: cl,
      change24hPct: chg24,
      quoteVolume24h: qv24,
      candles: slc,
      fundingRate: fr,
      fundingVelocity: fVel,
      oiUsd: oi0 || 0,
      oiChangePct: oiChg4Usd,
      oiDivergenceBearish: oiDivBear,
      topTraderLongShortRatio: topRatio,
      retailLongRatioPct: retailPct,
      spotCvdSlope: cvd,
      perpCvdSlope: cvd,
      hasOnChainData: false,
      liqFlushDetected: chg24 <= -14 && oiChg4Usd <= -8,
      btcRelativeStrengthPct: chg24 - btc24,
      evaluatedAtMs: ts + HOUR
    });
    const code = ev.state?.code;
    if (!ENTRY_STATES.has(code)) continue;
    const tp = ev.tradePlan;
    if (!tp || !(tp.stopLoss > 0) || !(tp.tp1 > 0) || !(tp.tp2 > 0)) continue;
    if (lastByState[code] !== undefined && ts - lastByState[code] < 4 * HOUR) continue;
    lastByState[code] = ts;

    const eIdx = k + 1;
    const ePxSig = cl;
    const rawSlDistFrac = Math.abs(ePxSig - tp.stopLoss) / ePxSig;
    const tp1DistFrac = Math.abs(tp.tp1 - ePxSig) / ePxSig;
    const tp2DistFrac = Math.abs(tp.tp2 - ePxSig) / ePxSig;
    if (!(rawSlDistFrac > 0.002 && tp2DistFrac > 0.002)) continue;

    const flPct = flAt(ts);
    const dir = tp.direction === 'LONG' ? 1 : -1;
    const frBps = fr * 10000;
    const xVec = [
      1,
      dir > 0 ? 1 : 0,
      code === 'STRONG_LONG' ? 1 : 0,
      code === 'CAPITULATION_FLIP' ? 1 : 0,
      code === 'FLIP_SHORT' ? 1 : 0,
      code === 'STRONG_SHORT' ? 1 : 0,
      0, // MEXC = 0 (clean Binance)
      clamp((Number(ev.convictionScore) || 70) / 100, 0, 1.2),
      clamp(frBps / 10, -4, 4),
      clamp(oiChg4Usd / 20, -3, 3),
      clamp((Number(ev.metrics?.zScore) || 0) / 3, -3, 3),
      0, // obiPct unavailable historically
      clamp((rawSlDistFrac * 100) / 15, 0, 3),
      clamp(flPct / 50, 0, 2)
    ];

    stateCounts[code] = (stateCounts[code] || 0) + 1;
    cands.push({
      id: `${sym}_${code}_${ts}`,
      sym, code, dir, sigTs: ts, eIdx, eTs: kl[eIdx][0],
      qv24, frBps, oiChg4Usd, retailPct, topRatio, conv: ev.convictionScore,
      chg24, cvd, zScore: ev.metrics?.zScore || 0,
      rawSlDistFrac, tp1DistFrac, tp2DistFrac,
      age14d: k >= 336,
      xVec
    });
  }
}
console.log(`Scanned ${evalCalls.toLocaleString()} bar snapshots in ${((Date.now() - tScan) / 1000).toFixed(1)}s | zeroOi=${skippedZeroOi} | candidates=${cands.length}`);
console.log('By state (4h dedup, qv>=$5M, |chg24|>=8%, REAL 1h OI):', stateCounts);

// Also count how many bars had STRONG_LONG with oi=0 vs real OI (diagnostic!)
cands.sort((a, b) => a.eTs - b.eTs || b.qv24 - a.qv24);

// 4. Exact hourly simulator matching `shadowVanillaMl.js` + hourly MTM DDc/DDw + counterfactual tracking
function simTradePath(c, opts) {
  const {
    maxH = 8, useTp1Be = true, capSlFrac = 0, useMonV2 = false, liveBrBug = false, useM5 = false,
    invert = false, entryLag = 0, rtFeePct = 0.40, slOvershoot = 0.02, allowShortCover = false
  } = opts;
  const coin = cbs.get(c.sym);
  const startIdx = c.eIdx + entryLag;
  if (!coin || startIdx >= coin.kl.length - 1) return null;
  const eTs = coin.kl[startIdx][0];
  const ePx = coin.kl[startIdx][1];
  if (!(ePx > 0)) return null;

  const isL = invert ? c.dir < 0 : c.dir > 0;
  const slCapped = capSlFrac > 0 && c.rawSlDistFrac > capSlFrac;
  const slDistFrac = slCapped ? capSlFrac : c.rawSlDistFrac;
  let stopPx = isL ? ePx * (1 - slDistFrac) : ePx * (1 + slDistFrac);
  const tp1Px = isL ? ePx * (1 + c.tp1DistFrac) : ePx * (1 - c.tp1DistFrac);
  const tp2Px = isL ? ePx * (1 + c.tp2DistFrac) : ePx * (1 - c.tp2DistFrac);
  const slDistPct = slDistFrac * 100;

  let tp1Hit = false, mfePct = 0, maePct = 0;
  let exitPx = null, exitReason = null, exitTs = eTs, exitIdx = startIdx;
  const marks = []; // [ts, mtmUnrlPct (incl funding accrued up to ts)]

  for (let f = 0; f < maxH; f++) {
    const idx = startIdx + f;
    const br = coin.kl[idx];
    if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], cl = br[4];
    const barEndTs = bts + HOUR;
    const hiR = ((isL ? (h - ePx) : (ePx - l)) / ePx) * 100;
    const loR = ((isL ? (l - ePx) : (ePx - h)) / ePx) * 100;
    if (hiR > mfePct) mfePct = hiR;
    if (loR < maePct) maePct = loR;

    const fAccNow = (isL ? -1 : 1) * fundSumStrict(coin.fp, eTs, bts) * 100;
    const fAccEnd = (isL ? -1 : 1) * fundSumStrict(coin.fp, eTs, barEndTs) * 100;

    // Worst intra-hour wick equity for DDw
    const remFracPre = tp1Hit && useTp1Be ? 0.5 : 1;
    const realizedTp1Pre = tp1Hit && useTp1Be ? 0.5 * c.tp1DistFrac * 100 : 0;
    const worstLegR = ((isL ? (l - ePx) : (ePx - h)) / ePx) * 100;
    const closeLegR = ((isL ? (cl - ePx) : (ePx - cl)) / ePx) * 100;

    // 1. SL checked FIRST (exact shadowVanillaMl.js ordering!)
    if (isL ? l <= stopPx : h >= stopPx) {
      const xp = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? (1 - slOvershoot) : (1 + slOvershoot));
      exitPx = xp;
      exitReason = tp1Hit && useTp1Be ? 'BE_STOP' : (slCapped ? 'SL_CAP_15' : 'HARD_SL');
      exitTs = barEndTs;
      exitIdx = idx;
      const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
      const grossPct = tp1Hit && useTp1Be ? 0.5 * (c.tp1DistFrac * 100) + 0.5 * remR : remR;
      const netPct = Math.max(-100, grossPct + fAccNow - rtFeePct);
      marks.push([barEndTs, realizedTp1Pre + remFracPre * Math.min(worstLegR, remR) + fAccNow, netPct]);
      return {
        c, eTs, ePx, exitTs, exitIdx, exitPx, exitReason, holdH: f + 1,
        isL, slDistFrac, slCapped, tp1Hit, mfePct, maePct,
        grossPct, fAccPct: fAccNow, feePct: rtFeePct, netPct, marks, maxH,
        stopPx0: isL ? ePx * (1 - slDistFrac) : ePx * (1 + slDistFrac), tp1Px, tp2Px, useTp1Be
      };
    }

    // 2. TP2 checked next
    if (isL ? h >= tp2Px : l <= tp2Px) {
      const remR = c.tp2DistFrac * 100;
      const grossPct = tp1Hit && useTp1Be ? 0.5 * (c.tp1DistFrac * 100) + 0.5 * remR : remR;
      const netPct = grossPct + fAccNow - rtFeePct;
      marks.push([barEndTs, realizedTp1Pre + remFracPre * worstLegR + fAccNow, netPct]);
      return {
        c, eTs, ePx, exitTs: barEndTs, exitIdx: idx, exitPx: tp2Px, exitReason: 'TP2_HIT', holdH: f + 1,
        isL, slDistFrac, slCapped, tp1Hit, mfePct, maePct,
        grossPct, fAccPct: fAccNow, feePct: rtFeePct, netPct, marks, maxH,
        stopPx0: isL ? ePx * (1 - slDistFrac) : ePx * (1 + slDistFrac), tp1Px, tp2Px, useTp1Be
      };
    }

    // 3. TP1 -> BE (only when useTp1Be=true)
    if (useTp1Be && !tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) {
      tp1Hit = true;
      stopPx = ePx;
    }

    const remFrac = tp1Hit && useTp1Be ? 0.5 : 1;
    const realizedTp1 = tp1Hit && useTp1Be ? 0.5 * c.tp1DistFrac * 100 : 0;
    const curR = closeLegR;
    const ageH = f + 1;

    // 4. Active in-trade machine exits (checked at closed 1h bar end, matching shadowVanillaMl.js)
    if (!tp1Hit && (useMonV2 || useM5)) {
      const flPct = flAt(bts);
      const brPct = liveBrBug ? (100 - flPct) : greenBrAt(bts);
      if (useMonV2 && ageH >= 1) {
        const slLeftPct = isL ? ((cl - stopPx) / ePx) * 100 : ((stopPx - cl) / ePx) * 100;
        const monRes = scoreVanillaMonV2(monModel, {
          slDistPct,
          fracTime: clamp(ageH / maxH, 0, 1.5),
          slLeftPct, curR, mfe: mfePct, flNow: flPct, brNow: brPct
        });
        if (monRes.available && monRes.shouldExit) {
          const netPct = Math.max(-100, curR + fAccEnd - rtFeePct);
          marks.push([barEndTs, realizedTp1 + remFrac * worstLegR + fAccEnd, netPct]);
          return {
            c, eTs, ePx, exitTs: barEndTs, exitIdx: idx, exitPx: cl, exitReason: 'MON_V2_CUT', holdH: ageH,
            isL, slDistFrac, slCapped, tp1Hit, mfePct, maePct,
            grossPct: curR, fAccPct: fAccEnd, feePct: rtFeePct, netPct, marks, maxH,
            stopPx0: isL ? ePx * (1 - slDistFrac) : ePx * (1 + slDistFrac), tp1Px, tp2Px, useTp1Be
          };
        }
      }
      if (useM5 && ageH >= 4 && curR < -5) {
        const { rate } = lastFundRateAt(coin.fl, bts);
        const frBps = rate * 10000;
        // Exact live shadowVanillaMl.js dOi4: coin-unit sumOpenInterest at closed bar (t-1h vs t-5h)
        const mTs = bts - HOUR, mTs4 = mTs - 4 * HOUR;
        const o0 = +coin.oi[mTs], o4 = +coin.oi[mTs4], p0 = coin.px.get(mTs) || cl, p4 = coin.px.get(mTs4);
        const dOi4 = o0 > 0 && o4 > 0 && p0 > 0 && p4 > 0 ? ((o0 / p0) - (o4 / p4)) / (o4 / p4) * 100 : NaN;
        const m5Flip = (isL ? frBps >= 2 : frBps <= -2) || (Number.isFinite(dOi4) && dOi4 <= -10);
        if (m5Flip) {
          const netPct = Math.max(-100, curR + fAccEnd - rtFeePct);
          marks.push([barEndTs, realizedTp1 + remFrac * worstLegR + fAccEnd, netPct]);
          return {
            c, eTs, ePx, exitTs: barEndTs, exitIdx: idx, exitPx: cl, exitReason: 'M5_FLIP_CUT', holdH: ageH,
            isL, slDistFrac, slCapped, tp1Hit, mfePct, maePct,
            grossPct: curR, fAccPct: fAccEnd, feePct: rtFeePct, netPct, marks, maxH,
            stopPx0: isL ? ePx * (1 - slDistFrac) : ePx * (1 + slDistFrac), tp1Px, tp2Px, useTp1Be
          };
        }
      }
    }

    if (ageH === maxH) {
      const grossPct = tp1Hit && useTp1Be ? 0.5 * (c.tp1DistFrac * 100) + 0.5 * curR : curR;
      const netPct = Math.max(-100, grossPct + fAccEnd - rtFeePct);
      marks.push([barEndTs, realizedTp1 + remFrac * worstLegR + fAccEnd, netPct]);
      return {
        c, eTs, ePx, exitTs: barEndTs, exitIdx: idx, exitPx: cl, exitReason: 'TIME_EXIT', holdH: ageH,
        isL, slDistFrac, slCapped, tp1Hit, mfePct, maePct,
        grossPct, fAccPct: fAccEnd, feePct: rtFeePct, netPct, marks, maxH,
        stopPx0: isL ? ePx * (1 - slDistFrac) : ePx * (1 + slDistFrac), tp1Px, tp2Px, useTp1Be
      };
    }

    marks.push([barEndTs, realizedTp1 + remFrac * worstLegR + fAccEnd, realizedTp1 + remFrac * curR + fAccEnd]);
  }
  return null;
}

function simPortfolio(list, opts = {}) {
  const {
    slotFrac = 0.10, maxConc = 10, lev = 1, maxTot = 1.0,
    dropSyms = null, states = null, useRidgeGate = false,
    tieMode = 'qv_desc', keepTrades = false
  } = opts;
  const src = list.filter((c) => {
    if (dropSyms && dropSyms.has(c.sym)) return false;
    if (states && !states.has(c.code)) return false;
    return true;
  });
  // Group by eTs, deterministic sort
  const byTs = new Map();
  for (const c of src) (byTs.get(c.eTs) || byTs.set(c.eTs, []).get(c.eTs)).push(c);
  const tsList = [...byTs.keys()].sort((a, b) => a - b);

  let eq = 1000, peakC = 1000, peakW = 1000, ddC = 0, ddW = 0;
  const open = [];
  const exTrades = [];
  const reasonCnt = {};
  const coinPnl = new Map();
  const halfStats = { H2_25: { n: 0, w: 0, s: 0 }, H1_26: { n: 0, w: 0, s: 0 }, H2_26: { n: 0, w: 0, s: 0 } };
  const dailyEq = new Float64Array(N_DAYS);
  dailyEq.fill(1000);
  let lastDay = 0;

  // Causal online Ridge brain (trains strictly on matured closed trades `exitTs <= curTs`)
  const samples = [];
  let ridgeW = null, lastFitN = 0;

  // Hourly MTM map (only for hours with open trades)
  const mtmAt = (ts) => {
    let uc = 0, uw = 0;
    for (const pos of open) {
      const m = pos.tr.marks;
      // linear scan or idx pointer
      while (pos.mPtr + 1 < m.length && m[pos.mPtr + 1][0] <= ts) pos.mPtr++;
      if (pos.mPtr < m.length && m[pos.mPtr][0] <= ts) {
        uw += pos.notional * (m[pos.mPtr][1] / 100);
        uc += pos.notional * (m[pos.mPtr][2] / 100);
      }
    }
    return { eqC: Math.max(0, eq + uc), eqW: Math.max(0, eq + uw) };
  };

  const closeUpTo = (ts) => {
    open.sort((a, b) => a.tr.exitTs - b.tr.exitTs);
    while (open.length && open[0].tr.exitTs <= ts) {
      const pos = open.shift();
      const tr = pos.tr;
      const pnlUsd = pos.notional * (tr.netPct / 100);
      eq = Math.max(0, eq + pnlUsd);
      coinPnl.set(tr.c.sym, (coinPnl.get(tr.c.sym) || 0) + pnlUsd);
      reasonCnt[tr.exitReason] = (reasonCnt[tr.exitReason] || 0) + 1;
      const hk = half18(tr.eTs);
      halfStats[hk].n++; if (tr.netPct > 0) halfStats[hk].w++; halfStats[hk].s += tr.netPct;
      if (keepTrades) exTrades.push({ ...tr, pnlUsd, notional: pos.notional });
      const di = clamp(dayIdx(tr.exitTs), 0, N_DAYS - 1);
      for (let d = lastDay; d <= di; d++) if (d > lastDay) dailyEq[d] = eq;
      dailyEq[di] = eq;
      lastDay = Math.max(lastDay, di);
      if (eq > peakC) peakC = eq;
      const ddcNow = peakC > 0 ? ((peakC - eq) / peakC) * 100 : 0;
      if (ddcNow > ddC) ddC = ddcNow;
      if (useRidgeGate) {
        samples.push({ x: tr.c.xVec, y: clamp(tr.netPct, -25, 45) });
        if (samples.length > 2500) samples.shift();
        if (samples.length >= 25 && samples.length - lastFitN >= 5) {
          ridgeW = fitRidge(samples.map((s) => s.x), samples.map((s) => s.y), 100);
          lastFitN = samples.length;
        }
      }
    }
    if (open.length) {
      const { eqC, eqW } = mtmAt(ts);
      if (eqC > peakC) peakC = eqC;
      if (eqW > peakW) peakW = eqW;
      const dc = peakC > 0 ? ((peakC - eqC) / peakC) * 100 : 0;
      const dw = peakW > 0 ? ((peakW - eqW) / peakW) * 100 : 0;
      if (dc > ddC) ddC = dc;
      if (dw > ddW) ddW = dw;
      const di = clamp(dayIdx(ts), 0, N_DAYS - 1);
      for (let d = lastDay + 1; d < di; d++) dailyEq[d] = eq;
      dailyEq[di] = eqC;
      lastDay = Math.max(lastDay, di);
    }
  };

  let nExec = 0, nWin = 0, sumR = 0, gWin = 0, gLoss = 0, gatedSkip = 0;
  let lastHrTs = tsList.length ? tsList[0] : D0;
  for (const ts of tsList) {
    // True hourly MTM sweep between events whenever positions are open
    for (let h = lastHrTs + HOUR; h < ts && open.length; h += HOUR) {
      closeUpTo(h);
    }
    closeUpTo(ts);
    lastHrTs = ts;
    const batch = byTs.get(ts);
    if (tieMode === 'qv_desc') batch.sort((a, b) => b.qv24 - a.qv24 || a.sym.localeCompare(b.sym));
    else if (tieMode === 'fr_asc') batch.sort((a, b) => a.frBps - b.frBps || b.qv24 - a.qv24);
    else batch.sort((a, b) => a.sym.localeCompare(b.sym));

    for (const c of batch) {
      if (open.length >= maxConc || open.some((o) => o.tr.c.sym === c.sym)) continue;
      if (useRidgeGate && ridgeW && dot(ridgeW, c.xVec) <= 0) { gatedSkip++; continue; }
      const { eqC } = mtmAt(ts);
      const usedM = open.reduce((s, o) => s + o.margin, 0);
      const margin = Math.min(eqC * slotFrac, Math.max(0, eqC * maxTot - usedM));
      if (margin < 10) continue;
      const tr = simTradePath(c, opts);
      if (!tr) continue;
      open.push({ tr, margin, notional: margin * lev, mPtr: 0 });
      nExec++;
      if (tr.netPct > 0) { nWin++; gWin += tr.netPct; } else gLoss += Math.abs(tr.netPct);
      sumR += tr.netPct;
    }
  }
  for (let h = lastHrTs + HOUR; open.length; h += HOUR) {
    closeUpTo(h);
    if (h > D1 + 7 * DAY) break;
  }
  closeUpTo(Infinity);
  for (let d = lastDay + 1; d < N_DAYS; d++) dailyEq[d] = eq;

  const dailyRets = [];
  for (let d = 1; d < N_DAYS; d++) dailyRets.push(dailyEq[d - 1] > 0 ? (dailyEq[d] - dailyEq[d - 1]) / dailyEq[d - 1] : 0);
  const s = std(dailyRets);
  const srM = s > 0 ? (mean(dailyRets) / s) * Math.sqrt(365) : 0;
  const topCoins = [...coinPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]);
  return {
    eq, n: nExec, wr: nExec ? (nWin / nExec) * 100 : 0, avg: nExec ? sumR / nExec : 0,
    pf: gLoss > 0 ? gWin / gLoss : 99, ddC, ddW: Math.max(ddC, ddW), srM,
    dsr500: dsr(dailyRets, 500) * 100, dailyRets, reasonCnt, halfStats, topCoins, coinPnl,
    gatedSkip, exTrades
  };
}

const fmtRow = (label, r) => {
  const hs = ['H2_25', 'H1_26', 'H2_26'].map((k) => {
    const h = r.halfStats[k];
    return `${k}:${h.n}/${h.n ? (h.s / h.n).toFixed(1) : '0.0'}%`;
  }).join(' ');
  const rc = Object.entries(r.reasonCnt).map(([k, v]) => `${k}=${v}`).join(' ');
  return `  ${label.padEnd(28)} | n=${String(r.n).padStart(4)} WR=${r.wr.toFixed(1).padStart(4)}% PF=${r.pf.toFixed(2).padStart(4)} avg=${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2)}% | $${String(Math.round(r.eq)).padStart(5)} DDc=${r.ddC.toFixed(1)}% DDw=${r.ddW.toFixed(1)}% SRm=${r.srM.toFixed(2).padStart(5)} DSR=${r.dsr500.toFixed(0).padStart(2)}% | ${hs} | ${rc}`;
};

// ==================== PART 1: EXACT #35 / #36 / #37 + COMPONENT ABLATION ====================
console.log('\n=== PART 1: 18M TORTURE MATRIX — #35 vs #36 vs #37 + COMPONENT ABLATION ($1k, 10%x1x, 0.40%RT, 2%SL, qv24 desc) ===');
const cfgs = [
  ['#35 BLIND_8H (ctrl)',          { maxH: 8,  useTp1Be: true,  capSlFrac: 0,    useMonV2: false, useM5: false, keepTrades: true }],
  ['#35 + SL_CAP_15 only',        { maxH: 8,  useTp1Be: true,  capSlFrac: 0.15, useMonV2: false, useM5: false }],
  ['#35 + MonV2(greenBr) only',   { maxH: 8,  useTp1Be: true,  capSlFrac: 0,    useMonV2: true,  liveBrBug: false, useM5: false }],
  ['#35 + MonV2(100-fl LIVE)',    { maxH: 8,  useTp1Be: true,  capSlFrac: 0,    useMonV2: true,  liveBrBug: true,  useM5: false }],
  ['#35 + M5_FLIP only',          { maxH: 8,  useTp1Be: true,  capSlFrac: 0,    useMonV2: false, useM5: true }],
  ['#36 LIVE_8H (100-fl)',        { maxH: 8,  useTp1Be: true,  capSlFrac: 0.15, useMonV2: true,  liveBrBug: true,  useM5: true, keepTrades: true }],
  ['#36 GREENBR_8H',              { maxH: 8,  useTp1Be: true,  capSlFrac: 0.15, useMonV2: true,  liveBrBug: false, useM5: true, keepTrades: true }],
  ['24h NO-BE (ctrl)',            { maxH: 24, useTp1Be: false, capSlFrac: 0,    useMonV2: false, useM5: false, keepTrades: true }],
  ['24h NO-BE + SL_CAP_15',       { maxH: 24, useTp1Be: false, capSlFrac: 0.15, useMonV2: false, useM5: false }],
  ['24h NO-BE + MonV2(gr)',       { maxH: 24, useTp1Be: false, capSlFrac: 0,    useMonV2: true,  liveBrBug: false, useM5: false }],
  ['24h NO-BE + M5_FLIP',         { maxH: 24, useTp1Be: false, capSlFrac: 0,    useMonV2: false, useM5: true }],
  ['#37 LIVE_24H (100-fl)',       { maxH: 24, useTp1Be: false, capSlFrac: 0.15, useMonV2: true,  liveBrBug: true,  useM5: true, keepTrades: true }],
  ['#37 GREENBR_24H',             { maxH: 24, useTp1Be: false, capSlFrac: 0.15, useMonV2: true,  liveBrBug: false, useM5: true, keepTrades: true }],
  ['#37 NO_SLCAP_24H (gr)',       { maxH: 24, useTp1Be: false, capSlFrac: 0,    useMonV2: true,  liveBrBug: false, useM5: true }],
  ['24h TP1->BE (ctrl)',          { maxH: 24, useTp1Be: true,  capSlFrac: 0,    useMonV2: false, useM5: false }],
  ['48h NO-BE (ctrl)',            { maxH: 48, useTp1Be: false, capSlFrac: 0,    useMonV2: false, useM5: false }],
  ['48h NO-BE + SL15+Mon+M5',     { maxH: 48, useTp1Be: false, capSlFrac: 0.15, useMonV2: true,  liveBrBug: false, useM5: true }],
  ['#36 + Online Ridge>0',        { maxH: 8,  useTp1Be: true,  capSlFrac: 0.15, useMonV2: true,  liveBrBug: true,  useM5: true, useRidgeGate: true }],
  ['#37 + Online Ridge>0',        { maxH: 24, useTp1Be: false, capSlFrac: 0.15, useMonV2: true,  liveBrBug: true,  useM5: true, useRidgeGate: true }],
  ['24h NO-BE + Online Ridge>0',  { maxH: 24, useTp1Be: false, capSlFrac: 0,    useMonV2: false, useM5: false, useRidgeGate: true }],
];
const res = {};
for (const [nm, o] of cfgs) {
  res[nm] = simPortfolio(cands, o);
  console.log(fmtRow(nm, res[nm]) + (o.useRidgeGate ? ` [skip=${res[nm].gatedSkip}]` : ''));
}

// ==================== PART 2: PAIRED BLOCK BOOTSTRAP (5,000, B=14d) ====================
console.log('\n=== PART 2: 5,000-PATH PAIRED BLOCK BOOTSTRAP (B=14d) ===');
for (const [a, b] of [
  ['#36 LIVE_8H (100-fl)', '#35 BLIND_8H (ctrl)'],
  ['#36 GREENBR_8H', '#35 BLIND_8H (ctrl)'],
  ['#37 LIVE_24H (100-fl)', '#35 BLIND_8H (ctrl)'],
  ['#37 LIVE_24H (100-fl)', '24h NO-BE (ctrl)'],
  ['#37 GREENBR_24H', '24h NO-BE (ctrl)'],
  ['24h NO-BE (ctrl)', '#35 BLIND_8H (ctrl)'],
  ['48h NO-BE (ctrl)', '#35 BLIND_8H (ctrl)'],
  ['#36 + SL_CAP_15? -> #35+SL15', null],
]) {
  if (!b) continue;
  const bt = blockBoot(res[a].dailyRets, res[b].dailyRets, 5000, 14);
  console.log(`  ${a.padEnd(26)} vs ${b.padEnd(22)} | P(Eq>${b.slice(0, 7)})=${bt.pEq.toFixed(1)}%  P(SR>${b.slice(0, 7)})=${bt.pSr.toFixed(1)}%`);
}
const btSl = blockBoot(res['#35 + SL_CAP_15 only'].dailyRets, res['#35 BLIND_8H (ctrl)'].dailyRets, 5000, 14);
console.log(`  #35 + SL_CAP_15 only       vs #35 BLIND_8H (ctrl)   | P(Eq)=${btSl.pEq.toFixed(1)}%  P(SR)=${btSl.pSr.toFixed(1)}%`);

// ==================== PART 3: COUNTERFACTUAL `savedVsBlindPct` BY EXIT REASON ====================
console.log('\n=== PART 3: EXACT COUNTERFACTUAL SAVED% PER MACHINE EXIT (MATCHED BY SIGNAL ID) ===');
function auditCf(mlLabel, baseLabel) {
  const bMap = new Map();
  for (const t of res[baseLabel].exTrades) bMap.set(t.c.id, t);
  const byR = {};
  for (const t of res[mlLabel].exTrades) {
    if (!['MON_V2_CUT', 'M5_FLIP_CUT', 'SL_CAP_15'].includes(t.exitReason)) continue;
    const bt = bMap.get(t.c.id); if (!bt) continue;
    const diff = t.netPct - bt.netPct;
    const rec = (byR[t.exitReason] ||= { n: 0, saved: 0, hurt: 0, sum: 0, mlSum: 0, bSum: 0 });
    rec.n++; if (diff > 0) rec.saved++; else if (diff < 0) rec.hurt++;
    rec.sum += diff; rec.mlSum += t.netPct; rec.bSum += bt.netPct;
  }
  console.log(`  ${mlLabel} vs ${baseLabel}:`);
  const entries = Object.entries(byR);
  if (!entries.length) console.log('    (0 machine cuts fired)');
  for (const [k, v] of entries) {
    console.log(`    ${k.padEnd(14)}: n=${v.n} saved=${v.saved} hurt=${v.hurt} | mlAvg=${(v.mlSum / v.n).toFixed(2)}% vs blindAvg=${(v.bSum / v.n).toFixed(2)}% | netSavedAvg=${(v.sum / v.n >= 0 ? '+' : '') + (v.sum / v.n).toFixed(2)}% (sum=${v.sum.toFixed(1)}%)`);
  }
}
auditCf('#36 LIVE_8H (100-fl)', '#35 BLIND_8H (ctrl)');
auditCf('#36 GREENBR_8H', '#35 BLIND_8H (ctrl)');
auditCf('#37 LIVE_24H (100-fl)', '24h NO-BE (ctrl)');
auditCf('#37 GREENBR_24H', '24h NO-BE (ctrl)');
auditCf('#37 LIVE_24H (100-fl)', '#35 BLIND_8H (ctrl)');

// ==================== PART 4: PER-STATE BREAKDOWN + EXACT SIGN-INVERTED CHECK ====================
console.log('\n=== PART 4: PER-STATE BREAKDOWN (ALL 4 STATES) & INVERTED SIGN CHECK (REAL FUNDING, 0.40%RT+2%SL) ===');
for (const code of ['STRONG_LONG', 'CAPITULATION_FLIP', 'FLIP_SHORT', 'STRONG_SHORT']) {
  const sSet1 = new Set([code]);
  const r35 = simPortfolio(cands, { states: sSet1, maxH: 8, useTp1Be: true });
  const r36 = simPortfolio(cands, { states: sSet1, maxH: 8, useTp1Be: true, capSlFrac: 0.15, useMonV2: true, liveBrBug: true, useM5: true });
  const r24 = simPortfolio(cands, { states: sSet1, maxH: 24, useTp1Be: false });
  const r37 = simPortfolio(cands, { states: sSet1, maxH: 24, useTp1Be: false, capSlFrac: 0.15, useMonV2: true, liveBrBug: true, useM5: true });
  const r48 = simPortfolio(cands, { states: sSet1, maxH: 48, useTp1Be: false });
  const rInv8 = simPortfolio(cands, { states: sSet1, maxH: 8, useTp1Be: false, invert: true });
  const rInv24 = simPortfolio(cands, { states: sSet1, maxH: 24, useTp1Be: false, invert: true });
  console.log(`\n  [${code}]`);
  console.log(fmtRow('  #35 (8h BE)', r35));
  console.log(fmtRow('  #36 (8h BE+Mach)', r36));
  console.log(fmtRow('  24h NO-BE', r24));
  console.log(fmtRow('  #37 (24h+Mach)', r37));
  console.log(fmtRow('  48h NO-BE', r48));
  console.log(fmtRow('  INVERTED 8h NO-BE', rInv8));
  console.log(fmtRow('  INVERTED 24h NO-BE', rInv24));
}

// ==================== PART 5: TORTURE, EX-TOP-10-COINS RE-SIM, 0.12% PARITY, TIE-BREAK & LEV ====================
console.log('\n=== PART 5: TORTURE (k+2, 5%SL, 0.60%RT), EX-TOP-10-COINS RE-SIM, 0.12%RT PARITY, TIE-BREAK & LEVERAGE ===');
for (const [nm, o] of [
  ['#35 BLIND_8H (ctrl)',     { maxH: 8,  useTp1Be: true }],
  ['#36 LIVE_8H (100-fl)',   { maxH: 8,  useTp1Be: true,  capSlFrac: 0.15, useMonV2: true, liveBrBug: true, useM5: true }],
  ['#37 LIVE_24H (100-fl)',  { maxH: 24, useTp1Be: false, capSlFrac: 0.15, useMonV2: true, liveBrBug: true, useM5: true }],
  ['24h NO-BE (ctrl)',       { maxH: 24, useTp1Be: false }],
  ['48h NO-BE (ctrl)',       { maxH: 48, useTp1Be: false }],
]) {
  const drop = new Set(res[nm].topCoins);
  const rEx10 = simPortfolio(cands, { ...o, dropSyms: drop });
  const rTort = simPortfolio(cands, { ...o, entryLag: 1, slOvershoot: 0.05, rtFeePct: 0.60 });
  const rLowFee = simPortfolio(cands, { ...o, rtFeePct: 0.12, slOvershoot: 0.0 });
  const rAz = simPortfolio(cands, { ...o, tieMode: 'az' });
  const r2x = simPortfolio(cands, { ...o, lev: 2, maxTot: 1.0 });
  const r3x = simPortfolio(cands, { ...o, lev: 3, maxTot: 1.0 });
  console.log(`\n  [${nm}] top10=${res[nm].topCoins.slice(0, 5).join(',')}...`);
  console.log(fmtRow('  EX-TOP-10-COINS', rEx10));
  console.log(fmtRow('  TORT(k+2,5%SL,.6%)', rTort));
  console.log(fmtRow('  PARITY(.12%RT,0SL)', rLowFee));
  console.log(fmtRow('  TIEBREAK A->Z', rAz));
  console.log(fmtRow('  2x LEV (10%m)', r2x));
  console.log(fmtRow('  3x LEV (10%m)', r3x));
}

// ==================== PART 6: EXACT STREAMING 1m INTRABAR WICK PARITY (#35, #36, #37) ====================
console.log('\n=== PART 6: EXACT 1m INTRABAR WICK PARITY (STREAMING, SL BEFORE TP) ===');
async function loadMonth1m(sym, ym) {
  if (ym >= '2025-07' && ym <= '2025-12') return (await readGzJson(path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', ym, `${sym}.json.gz`))) || [];
  if (ym >= '2026-01' && ym <= '2026-06') return (await readGzJson(path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', ym, `${sym}.json.gz`))) || [];
  const parts = [];
  for (const [v, sub] of [['token_scanner_90d_oos', 'chunks_1m'], ['token_scanner_90d', 'chunks_v2']]) {
    for (const ch of ['c1', 'c2', 'c3']) {
      const a = await readJson(path.join(CACHE, v, sub, ch, `${sym}.json`));
      if (Array.isArray(a)) parts.push(...a);
    }
  }
  return parts.sort((x, y) => +x[0] - +y[0]);
}

async function parity1m(label, trades, opts) {
  const bySM = new Map();
  for (const t of trades) {
    const k = `${t.c.sym}:${ymFromTs(t.eTs)}`;
    (bySM.get(k) || bySM.set(k, []).get(k)).push(t);
  }
  let pt = 0, pm = 0, nSl = 0, sN = 0, s1h = 0, s1m = 0, miss = 0;
  for (const [key, list] of bySM.entries()) {
    const [sym, ym] = key.split(':');
    const coin = cbs.get(sym); if (!coin) continue;
    const nd = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 1));
    const nYm = `${nd.getUTCFullYear()}-${String(nd.getUTCMonth() + 1).padStart(2, '0')}`;
    const m1 = await loadMonth1m(sym, ym);
    const needNext = list.some((t) => t.eTs + t.maxH * HOUR >= nd.getTime());
    const allB = needNext ? m1.concat(await loadMonth1m(sym, nYm)) : m1;

    for (const t of list) {
      let lo = 0, hi = allB.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (+allB[mid][0] < t.eTs) lo = mid + 1; else hi = mid; }
      const endTs = t.eTs + t.maxH * HOUR;
      if (lo >= allB.length || +allB[lo][0] >= endTs) { miss++; continue; }
      const ePx = +allB[lo][1];
      const isL = t.isL;
      let stopPx = isL ? ePx * (1 - t.slDistFrac) : ePx * (1 + t.slDistFrac);
      const tp1Px = isL ? ePx * (1 + t.c.tp1DistFrac) : ePx * (1 - t.c.tp1DistFrac);
      const tp2Px = isL ? ePx * (1 + t.c.tp2DistFrac) : ePx * (1 - t.c.tp2DistFrac);
      let tp1Hit = false, mfePct = 0, re1 = 'TIME_EXIT', r1 = 0, cnt = 0, lastIdx = lo;
      let nextHrTs = t.eTs + HOUR, hr = 0;

      for (let i = lo; i < allB.length && +allB[i][0] < endTs; i++) {
        cnt++; lastIdx = i;
        const bts = +allB[i][0], o = +allB[i][1], h = +allB[i][2], l = +allB[i][3], cl = +allB[i][4];
        const hiR = ((isL ? (h - ePx) : (ePx - l)) / ePx) * 100;
        if (hiR > mfePct) mfePct = hiR;

        if (isL ? l <= stopPx : h >= stopPx) {
          const xp = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 0.98 : 1.02);
          const remR = ((isL ? (xp - ePx) : (ePx - xp)) / ePx) * 100;
          const gross = tp1Hit && t.useTp1Be ? 0.5 * t.c.tp1DistFrac * 100 + 0.5 * remR : remR;
          const fA = (isL ? -1 : 1) * fundSumStrict(coin.fp, t.eTs, bts) * 100;
          r1 = Math.max(-100, gross + fA - 0.40);
          re1 = tp1Hit && t.useTp1Be ? 'BE_STOP' : (t.slCapped ? 'SL_CAP_15' : 'HARD_SL');
          break;
        }
        if (isL ? h >= tp2Px : l <= tp2Px) {
          const gross = tp1Hit && t.useTp1Be ? 0.5 * t.c.tp1DistFrac * 100 + 0.5 * t.c.tp2DistFrac * 100 : t.c.tp2DistFrac * 100;
          const fA = (isL ? -1 : 1) * fundSumStrict(coin.fp, t.eTs, bts) * 100;
          r1 = gross + fA - 0.40; re1 = 'TP2_HIT'; break;
        }
        if (t.useTp1Be && !tp1Hit && (isL ? h >= tp1Px : l <= tp1Px)) { tp1Hit = true; stopPx = ePx; }

        if (bts + 60_000 >= nextHrTs) {
          hr++; nextHrTs += HOUR;
          if (!tp1Hit && (opts.useMonV2 || opts.useM5)) {
            const curR = ((isL ? (cl - ePx) : (ePx - cl)) / ePx) * 100;
            const hKey = Math.floor(bts / HOUR) * HOUR;
            const flPct = flAt(hKey);
            const brPct = opts.liveBrBug ? (100 - flPct) : greenBrAt(hKey);
            if (opts.useMonV2 && hr >= 1) {
              const slLeftPct = isL ? ((cl - stopPx) / ePx) * 100 : ((stopPx - cl) / ePx) * 100;
              const mr = scoreVanillaMonV2(monModel, { slDistPct: t.slDistFrac * 100, fracTime: clamp(hr / t.maxH, 0, 1.5), slLeftPct, curR, mfe: mfePct, flNow: flPct, brNow: brPct });
              if (mr.available && mr.shouldExit) {
                const fA = (isL ? -1 : 1) * fundSumStrict(coin.fp, t.eTs, bts + 60_000) * 100;
                r1 = Math.max(-100, curR + fA - 0.40); re1 = 'MON_V2_CUT'; break;
              }
            }
            if (opts.useM5 && hr >= 4 && curR < -5) {
              const { rate } = lastFundRateAt(coin.fl, bts);
              const frBps = rate * 10000;
              const mTs = hKey - HOUR, mTs4 = mTs - 4 * HOUR;
              const o0 = +coin.oi[mTs], o4 = +coin.oi[mTs4], p0 = coin.px.get(mTs) || cl, p4 = coin.px.get(mTs4);
              const dOi4 = o0 > 0 && o4 > 0 && p0 > 0 && p4 > 0 ? ((o0 / p0) - (o4 / p4)) / (o4 / p4) * 100 : NaN;
              if ((isL ? frBps >= 2 : frBps <= -2) || (Number.isFinite(dOi4) && dOi4 <= -10)) {
                const fA = (isL ? -1 : 1) * fundSumStrict(coin.fp, t.eTs, bts + 60_000) * 100;
                r1 = Math.max(-100, curR + fA - 0.40); re1 = 'M5_FLIP_CUT'; break;
              }
            }
          }
        }
      }
      if (cnt < 30) { miss++; continue; }
      if (re1 === 'TIME_EXIT') {
        const last = allB[lastIdx], curR = ((isL ? (+last[4] - ePx) : (ePx - +last[4])) / ePx) * 100;
        const gross = tp1Hit && t.useTp1Be ? 0.5 * t.c.tp1DistFrac * 100 + 0.5 * curR : curR;
        const fA = (isL ? -1 : 1) * fundSumStrict(coin.fp, t.eTs, +last[0] + 60_000) * 100;
        r1 = Math.max(-100, gross + fA - 0.40);
      }
      const isSl1h = t.exitReason === 'HARD_SL' || t.exitReason === 'SL_CAP_15' || t.exitReason === 'BE_STOP';
      const isSl1m = re1 === 'HARD_SL' || re1 === 'SL_CAP_15' || re1 === 'BE_STOP';
      pt++; if (re1 === t.exitReason) pm++;
      if (!isSl1h && isSl1m) nSl++;
      if (isSl1h && !isSl1m) sN++;
      s1h += t.netPct; s1m += r1;
    }
  }
  console.log(`  1m ${label.padEnd(22)} | exact=${pm}/${pt} (miss=${miss}) nonSL→SL=${nSl} SL→nonSL=${sN} avg1h=${(s1h / Math.max(1, pt)).toFixed(2)}% avg1m=${(s1m / Math.max(1, pt)).toFixed(2)}% Δ=${((s1m - s1h) / Math.max(1, pt)).toFixed(2)}%`);
}
await parity1m('#35 BLIND_8H', res['#35 BLIND_8H (ctrl)'].exTrades, { useMonV2: false, useM5: false });
await parity1m('#36 LIVE_8H', res['#36 LIVE_8H (100-fl)'].exTrades, { useMonV2: true, liveBrBug: true, useM5: true });
await parity1m('#37 LIVE_24H', res['#37 LIVE_24H (100-fl)'].exTrades, { useMonV2: true, liveBrBug: true, useM5: true });

console.log(`\nDone in ${((Date.now() - tStart) / 1000).toFixed(1)}s`);
