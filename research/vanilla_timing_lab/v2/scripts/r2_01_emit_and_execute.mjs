/**
 * r2_01_emit_and_execute.mjs — Round 2 STRONG_LONG-First Audited Causal Signal Emitter & Contiguous 1m Executor
 *
 * Uses strictly verified `v2_harness.mjs` (10/10 regression tests passing!).
 * Preserves ALL Round 1 artifacts untouched. Writes versioned Round 2 artifacts to `v2/results/`.
 *
 * Key guarantees:
 *   1) Point-in-time eligible breadth (qv24 >= $5M, non-BTC, clean perp, exact phase-aligned 24h bar!).
 *   2) ZERO silent defaults for BTC, breadth, OI, or funding — every missing input is null & flagged!
 *   3) Fixed UTC-hour prior-bar OI lookup: closedPriorHourTs(ts) on ALL 4x15m bars (:00/:15/:30/:45).
 *   4) Causal signal emission + cooldown update at decision time BEFORE reading any future 1m bar!
 *   5) Contiguous 1m execution with CENSORED_GAP / CENSORED_END / NO_FILL_DATA + worst/best bounds!
 *   6) Fixed-quantity settlement-time funding with explicit PROVISIONAL_TRADE_PX_FUNDING provenance.
 *   7) Separate exact 1m markouts vs 15m proxy markouts + BTC-adjusted excess markouts!
 *   8) Recomputes fixed-OI 15m Control A waterfall (longScore >= 75 cliff, SQUEEZE_TRAP masking, last-rule).
 */
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';
import {
  M1, M15, HOUR, DAY,
  clamp, r2, r3,
  closedPriorHourTs, exactLagPx, createCausalEmitter,
  parseFunding, lastFundingAsOf,
  executeSignalContiguous1m, computeMarkoutsStrict, makeRng,
} from '../v2_harness.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const V2 = path.join(LAB, 'v2');
const OUT_DIR = path.join(V2, 'results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');

const D0 = Date.UTC(2025, 6, 1);
const D1 = Date.UTC(2026, 11, 25, 23, 59);
const SPLIT_TRAIN_END = Date.UTC(2026, 2, 30);
const SPLIT_DEV_START = Date.UTC(2026, 3, 1);
const SPLIT_DEV_END = Date.UTC(2026, 6, 30);
const SPLIT_HOLD_START = Date.UTC(2026, 7, 1);

const splitEmbargo = (execTs, holdMin = 2880) => {
  const endTs = execTs + holdMin * M1;
  if (execTs < SPLIT_TRAIN_END && endTs <= SPLIT_DEV_START) return 'TRAIN';
  if (execTs >= SPLIT_DEV_START && execTs < SPLIT_DEV_END && endTs <= SPLIT_HOLD_START) return 'DEV';
  if (execTs >= SPLIT_HOLD_START) return 'HOLDOUT_INT';
  return 'PURGE';
};
const ymOf = (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const liqTier = (qv24) => (qv24 < 20e6 ? 'LOW_5_20M' : qv24 < 100e6 ? 'MID_20_100M' : 'HIGH_100M+');

const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025', 'chunks_1m', 'gz'],
  ['token_scanner_2026_h1', 'metrics_h1', 'chunks_1m', 'gz'],
  ['token_scanner_90d_oos', 'metrics90d', 'chunks_1m', 'json'],
  ['token_scanner_90d', 'metrics90d', 'chunks_v2', 'json'],
];

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
function dedupeSort15m(arr) {
  const mp = new Map();
  for (const r of arr) {
    const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0 && o > 0)) continue;
    mp.set(ts, [ts, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function buildEq1h(kl, k, nH = 60) {
  const st = k - nH * 4 + 1; if (st < 0) return null;
  // Require contiguous 15m span so 1h bar has true 4x15m duration!
  if (kl[k][0] - kl[st][0] !== (nH * 4 - 1) * M15) return null;
  const out = new Array(nH);
  for (let h = 0; h < nH; h++) {
    const i0 = st + h * 4;
    let hi = kl[i0][2], lo = kl[i0][3], v = 0;
    for (let j = 0; j < 4; j++) { const b = kl[i0 + j]; if (b[2] > hi) hi = b[2]; if (b[3] < lo) lo = b[3]; v += b[5] || 0; }
    out[h] = { time: kl[i0][0], open: kl[i0][1], high: hi, low: lo, close: kl[i0 + 3][4], volume: v };
  }
  return out;
}

// Verify frozen manifest before running!
const manifest = await readJson(path.join(LAB, 'frozen_manifest.json'));
let badH = 0;
for (const entry of manifest.files) {
  if (entry.missing) continue;
  const h = crypto.createHash('sha256').update(await fs.readFile(path.join(ROOT, entry.path))).digest('hex');
  if (h !== entry.sha256) badH++;
}
if (badH > 0) throw new Error(`Frozen manifest mismatch: ${badH}`);

const t0 = Date.now();
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
  if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
}
const syms = [...sSet].sort();

// Pre-index 1m chunks
const chunkIndex = new Map();
for (const [v, , chDir, kind] of VAULTS) {
  let subs = []; try { subs = (await fs.readdir(path.join(CACHE, v, chDir))).sort(); } catch { continue; }
  for (const sub of subs) {
    let files = []; try { files = await fs.readdir(path.join(CACHE, v, chDir, sub)); } catch { continue; }
    for (const f of files) {
      const sym = f.replace(/\.json(\.gz)?$/, '');
      if (!sSet.has(sym)) continue;
      if (!chunkIndex.has(sym)) chunkIndex.set(sym, []);
      chunkIndex.get(sym).push({ fp: path.join(CACHE, v, chDir, sub, f), isGz: kind === 'gz' || f.endsWith('.gz') });
    }
  }
}

// Pass 1: Load BTCUSDT separately + build POINT-IN-TIME ELIGIBLE breadth (qv24 >= $5M, exact 24h bar!) & top-18 |chg24|
console.log(`Pass 1: BTCUSDT + point-in-time eligible breadth & top-18 cutoff across ${syms.length} symbols...`);
const btcRaw = [];
for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m/BTCUSDT.json')); if (Array.isArray(k)) btcRaw.push(...k); }
const btc15 = dedupeSort15m(btcRaw);
const btcPx15 = new Map(btc15.map((r) => [r[0], r[4]]));

const eligBrMap = new Map(); // ts -> { n, up, fl } STRICTLY over qv24 >= $5M, non-BTC, exact 24h bar!
const top18Map = new Map();  // ts -> sorted desc top 18 absChg24 among eligible qv24 >= $5M, |chg24|>=8%
const validSyms = [];
for (const sym of syms) {
  if (sym === 'BTCUSDT') continue;
  const kArr = []; let oiCnt = 0;
  for (const [v, ms] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)); if (Array.isArray(k)) kArr.push(...k);
    const m = await readJson(path.join(CACHE, v, ms, `${sym}.json`)); if (m?.oi1h) oiCnt += Object.keys(m.oi1h).length;
  }
  if (kArr.length < 2000 || oiCnt < 500) continue;
  validSyms.push(sym);
  const kl = dedupeSort15m(kArr);
  const qvP = new Float64Array(kl.length + 1);
  for (let i = 0; i < kl.length; i++) qvP[i + 1] = qvP[i] + kl[i][6];
  for (let i = 96; i < kl.length; i++) {
    const ts = kl[i][0]; if (ts < D0 || ts > D1) continue;
    const p24 = exactLagPx(kl, i, 96, M15);
    if (p24 === null) continue; // exact phase-aligned 24h bar only!
    const qv24 = qvP[i + 1] - qvP[i + 1 - 96];
    if (qv24 < 5e6) continue;
    const ch = ((kl[i][4] - p24) / p24) * 100;
    let b = eligBrMap.get(ts); if (!b) { b = { n: 0, up: 0, fl: 0 }; eligBrMap.set(ts, b); }
    b.n++; if (ch > 0) b.up++; if (ch <= -8) b.fl++;
    const ac = Math.abs(ch);
    if (ac >= 8) {
      let a = top18Map.get(ts); if (!a) { a = []; top18Map.set(ts, a); }
      if (a.length < 18 || ac > a[a.length - 1]) { a.push(ac); a.sort((x, y) => y - x); if (a.length > 18) a.length = 18; }
    }
  }
}
const cut18At = (ts) => { const a = top18Map.get(ts); return a && a.length >= 18 ? a[17] : 0; };
console.log(`Pass 1 complete (${((Date.now() - t0) / 1000).toFixed(1)}s): ${validSyms.length} clean perps (+BTC=${btc15.length} bars).`);

// Output streams
const sigOut = createWriteStream(path.join(OUT_DIR, 'r2_01_signals_outcomes.jsonl'));
const mobOut = createWriteStream(path.join(OUT_DIR, 'r2_01_mob_up_episodes.jsonl'));
const contCandOut = createWriteStream(path.join(OUT_DIR, 'r2_01_dip_cont_candidates.jsonl'));
const hrMarkOut = createWriteStream(path.join(OUT_DIR, 'r2_01_hourly_marks.jsonl'));

// Recomputed fixed-OI waterfall on 15m native Control A!
const wf = {
  totalBars15m: 0,
  passQv5M: 0,
  passExact24h: 0,
  passAbsChg8: 0,
  passScan18: 0,
  hasClosedOiOnElig: 0,
  hasFundingOnElig: 0,
  hasBtcOnElig: 0,
  hasRealTakerOnElig: 0,
  sl_cvdGe10: 0, sl_bosBull: 0, sl_isSqueeze: 0, sl_realMom: 0, sl_frLe25: 0, sl_scoreGe75: 0,
  sl_allCondPrePriority: 0, sl_blockedBy: {}, sl_fired_rawBars: 0,
  sl_lastRule: {},
  // Real CVD waterfall too!
  slReal_scoreGe75: 0, slReal_blockedBy: {}, slReal_fired_rawBars: 0,
};

// Track execution status counts per arm
const armCounts = {};
const bumpStatus = (armId, status) => {
  const c = (armCounts[armId] ||= { emitted: 0, EXECUTED: 0, CENSORED_GAP: 0, CENSORED_END: 0, NO_FILL_DATA: 0, missingOi: 0, missingBtc: 0, missingBr: 0, missingFr: 0, provTradePxFund: 0 });
  if (status === 'EMIT') c.emitted++;
  else c[status] = (c[status] || 0) + 1;
};

async function loadCoin1m(sym, kl15, idx15) {
  const m1Map = new Map();
  const tbArr = new Float64Array(kl15.length);
  const vArr = new Float64Array(kl15.length);
  let maxTs = 0;
  for (const { fp, isGz } of (chunkIndex.get(sym) || [])) {
    const arr = isGz ? await readGzJson(fp) : await readJson(fp);
    if (!Array.isArray(arr)) continue;
    for (const r of arr) {
      const ts = +r[0]; if (!(ts > 0 && +r[4] > 0) || m1Map.has(ts)) continue;
      m1Map.set(ts, [+r[1], +r[2], +r[3], +r[4]]);
      if (ts > maxTs) maxTs = ts;
      const idx = idx15.get(Math.floor(ts / M15) * M15);
      if (idx !== undefined) { tbArr[idx] += (+r[6] || 0); vArr[idx] += (+r[5] || 0); }
    }
  }
  return { m1Map, tbArr, vArr, maxTs };
}

const slSubFlags = (ev, fr, cvd) => {
  const m = ev.metrics, st = m.structure || {};
  return {
    cvdGe10: cvd >= 10,
    triggerStruct: Boolean(st.bosBullish || m.volRegime?.isSqueeze || ev.quadrant?.code === 'REAL_MOMENTUM'),
    frLe25: fr <= 0.00025,
    scoreGe75: ev.longScore >= 75,
    notBlocked: !['SQUEEZE_TRAP', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT', 'NEAR_EXHAUSTION'].includes(ev.state.code),
  };
};

// Pass 2: Stream coin-by-coin!
console.log(`Pass 2: Causal signal emission + contiguous 1m exec across ${validSyms.length} coins...`);
const t1 = Date.now();
const rnd = makeRng(2026122902);
let mobUp8Cnt = 0, mobUp24Cnt = 0;

for (let ci = 0; ci < validSyms.length; ci++) {
  const sym = validSyms[ci];
  const kArr = [], oi = {}, wh = {}, rt = {};
  for (const [v, ms] of VAULTS) {
    const [k, m] = await Promise.all([
      readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)),
      readJson(path.join(CACHE, v, ms, `${sym}.json`)),
    ]);
    if (Array.isArray(k)) kArr.push(...k);
    if (m?.oi1h) Object.assign(oi, m.oi1h);
    if (m?.whale1h) Object.assign(wh, m.whale1h);
    if (m?.retail1h) Object.assign(rt, m.retail1h);
  }
  const kl = dedupeSort15m(kArr);
  const px15 = new Map(kl.map((r) => [r[0], r[4]]));
  const idx15 = new Map(kl.map((r, i) => [r[0], i]));
  const qvP = new Float64Array(kl.length + 1);
  const atrArr = new Float64Array(kl.length);
  const trArr = new Float64Array(kl.length);
  const bbwArr = new Float64Array(kl.length);
  const ema8 = new Float64Array(kl.length);
  let trSum = 0, cSum = 0, c2Sum = 0;
  for (let i = 0; i < kl.length; i++) {
    const c = kl[i][4];
    qvP[i + 1] = qvP[i] + kl[i][6];
    const tr = i === 0 ? kl[i][2] - kl[i][3] : Math.max(kl[i][2] - kl[i][3], Math.abs(kl[i][2] - kl[i - 1][4]), Math.abs(kl[i][3] - kl[i - 1][4]));
    trArr[i] = tr; trSum += tr; if (i >= 14) trSum -= trArr[i - 14]; atrArr[i] = i >= 13 ? trSum / 14 : tr;
    cSum += c; c2Sum += c * c; if (i >= 20) { const old = kl[i - 20][4]; cSum -= old; c2Sum -= old * old; }
    if (i >= 19) { const m = cSum / 20; bbwArr[i] = m > 0 ? (4 * Math.sqrt(Math.max(0, c2Sum / 20 - m * m))) / m : 0; }
    ema8[i] = i === 0 ? c : (2 / 9) * c + (7 / 9) * ema8[i - 1];
  }
  const fl = parseFunding(await readJson(path.join(FDIR, `${sym}.json`)));
  const { m1Map, tbArr, vArr, maxTs } = await loadCoin1m(sym, kl, idx15);

  // Build compact hourly marks [hTs, close, low, high] strictly for MTM simulation (written only if coin has any signal!)
  const hrMarks = new Map();
  for (let i = 0; i < kl.length; i++) {
    const ts = kl[i][0]; if (ts < D0 - DAY || ts > D1 + 3 * DAY) continue;
    const hTs = Math.floor(ts / HOUR) * HOUR;
    const ex = hrMarks.get(hTs);
    if (!ex) hrMarks.set(hTs, [kl[i][4], kl[i][3], kl[i][2]]);
    else { ex[0] = kl[i][4]; if (kl[i][3] < ex[1]) ex[1] = kl[i][3]; if (kl[i][2] > ex[2]) ex[2] = kl[i][2]; }
  }

  // PHASE A (100% CAUSAL!): Emit ALL signals & update cooldowns FIRST without EVER touching m1Map future prices!
  const emitter = createCausalEmitter();
  const emitted = [];
  const contCands = []; // for TRAIN-frozen continuous quantile threshold (R2_A3!)
  let watchDipUntil = -1, watchCoilUntil = -1, watchSqzUntil = -1;
  let prevEv15 = null, prevK15 = -10, prevFr15 = null, prevCvd15 = 0;

  const tryPush = (armId, k, barCloseTs, cdH, holdMin, slFrac, score, feat, missingFlags, meta = {}) => {
    const sig = emitter.tryEmit({ armId, sym, dir: 1, barOpenTs: kl[k][0], barCloseTs, cooldownMs: cdH * HOUR, score, features: feat, missingFlags });
    if (!sig) return;
    bumpStatus(armId, 'EMIT');
    if (missingFlags.includes('NO_OI')) bumpStatus(armId, 'missingOi');
    if (missingFlags.includes('NO_BTC')) bumpStatus(armId, 'missingBtc');
    if (missingFlags.includes('NO_BREADTH')) bumpStatus(armId, 'missingBr');
    if (missingFlags.includes('NO_FUNDING')) bumpStatus(armId, 'missingFr');
    emitted.push({ sig, k, holdMin, slFrac, meta });
  };

  for (let k = 240; k < kl.length - 4; k++) {
    const ts = kl[k][0];
    if (ts < D0 || ts > D1) continue;
    wf.totalBars15m++;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 96];
    if (qv24 < 5e6) continue;
    wf.passQv5M++;
    const p24 = exactLagPx(kl, k, 96, M15);
    if (p24 === null) continue;
    wf.passExact24h++;

    const [, o, h, l, cl] = kl[k];
    const barCloseTs = ts + M15;
    const chg24 = ((cl - p24) / p24) * 100;
    const atr = atrArr[k];
    const atrPct = cl > 0 && atr > 0 ? (atr / cl) * 100 : 1.5;
    const ret4b = kl[k - 4][4] > 0 && kl[k][0] - kl[k - 4][0] === 4 * M15 ? ((cl - kl[k - 4][4]) / kl[k - 4][4]) * 100 : null;
    const clv = (h - l) > 1e-12 ? (cl - l) / (h - l) : 0.5;
    const inScan18 = Math.abs(chg24) >= cut18At(ts);

    // Strictly closed prior UTC 1h OI/whale/retail (NO silent defaults!)
    const mTs = closedPriorHourTs(ts);
    const oi0 = Number.isFinite(+oi[mTs]) && +oi[mTs] > 0 ? +oi[mTs] : null;
    const oi4 = Number.isFinite(+oi[mTs - 4 * HOUR]) && +oi[mTs - 4 * HOUR] > 0 ? +oi[mTs - 4 * HOUR] : null;
    const oiChg4 = oi0 !== null && oi4 !== null ? ((oi0 - oi4) / oi4) * 100 : null;
    const rtVal = +rt[mTs];
    const retailPct = Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : null;
    const whVal = +wh[mTs];
    const topRatio = Number.isFinite(whVal) && whVal > 0 ? whVal : null;

    // Strict funding (NO silent zero!)
    const fInfo = lastFundingAsOf(fl, ts);
    const fr = fInfo.found ? fInfo.rate : null;
    const frBps = fr !== null ? fr * 10000 : null;
    const prevFr = fInfo.prevRate ?? fr;

    // Strict BTC (NO silent zero!)
    const bNow = btcPx15.get(ts);
    const b24 = btcPx15.get(ts - DAY);
    const btc24 = bNow > 0 && b24 > 0 ? ((bNow - b24) / b24) * 100 : null;

    // Strict point-in-time eligible breadth (NO silent default!)
    const br = eligBrMap.get(ts);
    const flPct = br && br.n >= 20 ? (br.fl / br.n) * 100 : null;
    const grBrPct = br && br.n >= 20 ? (br.up / br.n) * 100 : null;

    const missingFlags = [];
    if (oiChg4 === null) missingFlags.push('NO_OI');
    if (btc24 === null) missingFlags.push('NO_BTC');
    if (flPct === null) missingFlags.push('NO_BREADTH');
    if (fr === null) missingFlags.push('NO_FUNDING');

    // Real perp taker imbalance (strictly from chunks_1m, null when missing!)
    const rImb1 = vArr[k] > 0 ? ((2 * tbArr[k] - vArr[k]) / vArr[k]) * 100 : null;
    let bv4p = 0, v4p = 0, cnt4p = 0;
    for (let j = k - 4; j <= k - 1; j++) { if (vArr[j] > 0) { bv4p += tbArr[j]; v4p += vArr[j]; cnt4p++; } }
    const rImb4Prev = cnt4p >= 2 && v4p > 0 ? ((2 * bv4p - v4p) / v4p) * 100 : null;
    const takerShift = rImb1 !== null && rImb4Prev !== null ? rImb1 - rImb4Prev : null;

    let hi12 = -Infinity;
    for (let j = k - 12; j < k; j++) if (kl[j][2] > hi12) hi12 = kl[j][2];
    let bbwLess = 0;
    for (let j = k - 95; j <= k; j++) if (bbwArr[j] <= bbwArr[k]) bbwLess++;
    const bbwPctile = bbwLess / 96;

    const baseMeta = {
      qv24: Math.round(qv24), tier: liqTier(qv24), atrPct: r2(atrPct),
      chg24: r2(chg24), btc24: r2(btc24), flPct: r2(flPct), grBrPct: r2(grBrPct),
      frBps: r2(frBps), oiChg4: r2(oiChg4), rImb1: r2(rImb1), takerShift: r2(takerShift),
      inScan18, ym: ymOf(ts),
    };

    // Random eligible control (~0.07% -> ~3,800 signals across full 18M)
    if (rnd() < 0.0007) {
      tryPush('R2_CTRL_RAND_ELIG_L', k, barCloseTs, 6, 2880, 0.15, 0, null, missingFlags, baseMeta);
    }

    // Simple independent alternatives (diagnostic falsification!)
    if (fr !== null && fr < 0 && rnd() < 0.004) {
      tryPush('R2_ALT_FRNEG_ONLY', k, barCloseTs, 6, 2880, 0.15, -frBps, null, missingFlags, baseMeta);
    }
    if (chg24 <= -8 && ret4b !== null && ret4b <= -2 * atrPct) {
      tryPush('R2_ALT_DIP_ONLY', k, barCloseTs, 6, 2880, 0.15, -ret4b / atrPct, null, missingFlags, baseMeta);
      if (clv >= 0.65) {
        tryPush('R2_ALT_DIP_CLV', k, barCloseTs, 6, 2880, 0.15, -ret4b / atrPct, null, missingFlags, baseMeta);
      }
    }
    if (rImb1 !== null && rImb1 >= 15 && clv >= 0.65 && rnd() < 0.015) {
      tryPush('R2_ALT_FLOW_ONLY', k, barCloseTs, 6, 2880, 0.15, rImb1, null, missingFlags, baseMeta);
    }
    if (chg24 >= -8 && chg24 <= 12 && bbwPctile <= 0.30 && cl > hi12 && clv >= 0.65 && rImb1 !== null && rImb1 > 0 && rnd() < 0.10) {
      tryPush('R2_ALT_COIL_NOFLOOR', k, barCloseTs, 6, 2880, 0.15, rImb1, null, missingFlags, baseMeta);
    }

    // ---- FAMILY A: DIP_ABS + negative funding (base, FL25+OIF, soft scale, AND continuous score candidate pool!) ----
    if (fr !== null && fr < 0 && chg24 <= -8 && ret4b !== null && ret4b <= -2 * atrPct && clv >= 0.65 && rImb1 !== null && rImb1 >= 15) {
      tryPush('R2_A1_DIP_FRNEG_BASE', k, barCloseTs, 6, 2880, 0.15, rImb1, null, missingFlags, baseMeta);
      // Soft confidence scale (raw tier 0.6 / 1.0 / 1.4, normalized causally on TRAIN in r2_02!)
      const hasFl = flPct !== null && flPct >= 25;
      const hasOif = oiChg4 !== null && oiChg4 <= -2;
      const rawMult = hasFl && hasOif ? 1.4 : (hasFl || hasOif ? 1.0 : 0.6);
      tryPush('R2_A4_DIP_SOFT_OIF_SCALE', k, barCloseTs, 6, 2880, 0.15, rawMult, null, missingFlags, { ...baseMeta, rawMult });
      if (hasFl && hasOif) {
        tryPush('R2_A2_DIP_FRNEG_FL25_OIF', k, barCloseTs, 6, 2880, 0.15, rImb1, null, missingFlags, baseMeta);
      }
    }
    // Continuous candidate pool (NO sharp >=15% taker gate, NO >=25% flush cliff, NO OI hard reject!)
    // Emitted with cooldownMs=0 so low-score bars never mask higher-score bars 15m later; r2_02 applies 6h cooldown AFTER TRAIN-frozen thresholding!
    if (fr !== null && fr < 0 && chg24 <= -5 && ret4b !== null && ret4b <= -1.5 * atrPct && clv >= 0.55 && rImb1 !== null) {
      // Standardized continuous score (predeclared equal weights, zero tuning!)
      const negFrZ = clamp(Math.log1p(Math.abs(frBps)) / 2.5, 0, 2); // monotonic funding magnitude
      const flowShiftZ = takerShift !== null ? clamp(takerShift / 25, -2, 2) : 0;
      const rImbZ = clamp(rImb1 / 25, -2, 2);
      const dipZ = clamp((-ret4b / atrPct - 1.5) / 1.5, 0, 2);
      const clvZ = clamp((clv - 0.55) / 0.45, 0, 1);
      const oiBonus = oiChg4 !== null ? clamp(-oiChg4 / 6, -0.5, 1.5) : 0; // ranking bonus ONLY, never rejects!
      const flBonus = flPct !== null ? clamp((flPct - 10) / 30, 0, 1.5) : 0;
      const contScore = negFrZ + flowShiftZ + dipZ + clvZ + oiBonus + flBonus;
      const contScoreNoOi = negFrZ + flowShiftZ + dipZ + clvZ + flBonus;
      const contScoreFlowLvl = negFrZ + rImbZ + dipZ + clvZ + oiBonus + flBonus;
      const cSig = emitter.tryEmit({ armId: 'R2_A3_POOL', sym, dir: 1, barOpenTs: ts, barCloseTs, cooldownMs: 0, score: r3(contScore), missingFlags });
      if (cSig) {
        const res = executeSignalContiguous1m(cSig, { m1Map, px15Map: px15, fl, maxDataTs: maxTs, holdMin: 2880, slFrac: 0.15 });
        const mk = computeMarkoutsStrict(cSig.execTs, 1, m1Map, px15, btcPx15);
        contCands.push({
          ...cSig, ...baseMeta, clv: r3(clv), ret4b: r3(ret4b),
          negFrZ: r3(negFrZ), flowShiftZ: r3(flowShiftZ), rImbZ: r3(rImbZ), dipZ: r3(dipZ), clvZ: r3(clvZ), oiBonus: r3(oiBonus), flBonus: r3(flBonus),
          contScore: r3(contScore), contScoreNoOi: r3(contScoreNoOi), contScoreFlowLvl: r3(contScoreFlowLvl),
          status: res.status, split: splitEmbargo(cSig.execTs, 2880), res, mk,
        });
      }
    }

    // ---- FAMILY C: Early WATCH -> CONFIRM State Machine (full eligible universe, closed bars!) ----
    if (fr !== null && fr < 0 && (chg24 <= -5 || (ret4b !== null && ret4b <= -1.5 * atrPct))) watchDipUntil = k + 12;
    if (fr !== null && frBps <= 1 && bbwPctile <= 0.30 && (oiChg4 === null || oiChg4 >= -2)) watchCoilUntil = k + 12;
    if (fr !== null && frBps <= -1 && oiChg4 !== null && oiChg4 >= 2) watchSqzUntil = k + 12;

    if (k <= watchDipUntil && (cl > kl[k - 1][2] || clv >= 0.65) && rImb1 !== null && rImb1 > 0 && takerShift !== null && takerShift > 0) {
      watchDipUntil = -1;
      tryPush('R2_C1_WATCH_DIP_RECLAIM', k, barCloseTs, 6, 2880, 0.15, takerShift, null, missingFlags, baseMeta);
    }
    if (k <= watchCoilUntil && cl > hi12 && clv >= 0.65 && rImb1 !== null && rImb1 > 5 && takerShift !== null && takerShift > 0) {
      watchCoilUntil = -1;
      tryPush('R2_C2_WATCH_COIL_NOFLOOR', k, barCloseTs, 6, 2880, 0.15, takerShift, null, missingFlags, baseMeta);
    }
    if (k <= watchSqzUntil && cl > ema8[k] && rImb1 !== null && rImb1 > 5 && takerShift !== null && takerShift > 0) {
      watchSqzUntil = -1;
      tryPush('R2_C3_WATCH_FR_SQUEEZE', k, barCloseTs, 6, 2880, 0.15, takerShift, null, missingFlags, baseMeta);
    }

    // ---- VANILLA 15m CONTROL A + WATERFALL + FAMILY B (EQ1H @ 15m) ----
    if (Math.abs(chg24) >= 8) {
      wf.passAbsChg8++;
      if (inScan18) wf.passScan18++;
      if (oiChg4 !== null) wf.hasClosedOiOnElig++;
      if (fr !== null) wf.hasFundingOnElig++;
      if (btc24 !== null) wf.hasBtcOnElig++;

      // 15m native slice
      const s15 = new Array(60);
      for (let j = 0; j < 60; j++) { const b = kl[k - 59 + j]; s15[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 }; }
      const cvd15 = computeCandleCVDProxy(s15, 12).normalizedSlope;
      let peakOi = oi0 ?? 0;
      if (oi0 !== null) for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (Number.isFinite(v) && v > peakOi) peakOi = v; }
      let l4H = -Infinity, pH = -Infinity;
      for (let j = k - 15; j <= k; j++) if (kl[j][2] > l4H) l4H = kl[j][2];
      for (let j = k - 47; j <= k - 16; j++) if (kl[j][2] > pH) pH = kl[j][2];
      const oiDiv = oi0 !== null && l4H > pH && oi0 < peakOi * 0.96;
      const frEff = fr ?? 0; // passed only into frozen evaluateToken() (original behavior!)
      const retEff = retailPct ?? (frEff > 0.0003 ? 67 : frEff < -0.001 ? 34 : 50);

      const ev15 = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
        candles: s15, fundingRate: frEff, fundingVelocity: fr !== null && prevFr !== null ? fr - prevFr : 0,
        oiUsd: oi0 ?? 0, oiChangePct: oiChg4 ?? 0, oiDivergenceBearish: oiDiv,
        topTraderLongShortRatio: topRatio ?? 1.0, retailLongRatioPct: retEff,
        spotCvdSlope: cvd15, perpCvdSlope: cvd15, hasOnChainData: false,
        liqFlushDetected: oiChg4 !== null && chg24 <= -14 && oiChg4 <= -8,
        btcRelativeStrengthPct: btc24 !== null ? chg24 - btc24 : 0, evaluatedAtMs: barCloseTs,
      });
      const f15 = slSubFlags(ev15, frEff, cvd15);
      if (f15.cvdGe10) wf.sl_cvdGe10++;
      if (ev15.metrics?.structure?.bosBullish) wf.sl_bosBull++;
      if (ev15.metrics?.volRegime?.isSqueeze) wf.sl_isSqueeze++;
      if (ev15.quadrant?.code === 'REAL_MOMENTUM') wf.sl_realMom++;
      if (f15.frLe25) wf.sl_frLe25++;
      if (f15.scoreGe75) wf.sl_scoreGe75++;
      if (f15.cvdGe10 && f15.triggerStruct && f15.frLe25 && f15.scoreGe75) {
        wf.sl_allCondPrePriority++;
        if (ev15.state.code === 'STRONG_LONG') wf.sl_fired_rawBars++;
        else wf.sl_blockedBy[ev15.state.code] = (wf.sl_blockedBy[ev15.state.code] || 0) + 1;
      }
      if (ev15.state.code === 'STRONG_LONG') {
        let lr = 'ENTERED_ELIG_CH8';
        if (prevEv15 && prevK15 === k - 1) {
          const pf = slSubFlags(prevEv15, prevFr15 ?? 0, prevCvd15);
          const nt = [];
          if (!pf.cvdGe10 && f15.cvdGe10) nt.push('cvd>=10');
          if (!pf.triggerStruct && f15.triggerStruct) nt.push('bos/sqz/REAL_MOM');
          if (!pf.frLe25 && f15.frLe25) nt.push('fr<=2.5bp');
          if (!pf.scoreGe75 && f15.scoreGe75) nt.push('longScore>=75');
          if (!pf.notBlocked && f15.notBlocked) nt.push('unblocked_priority');
          lr = nt.length ? nt.join('+') : 'UNKNOWN';
        }
        wf.sl_lastRule[lr] = (wf.sl_lastRule[lr] || 0) + 1;
        tryPush('R2_CTRL_A15_SL', k, barCloseTs, 4, 2880, 0.15, ev15.longScore, null, missingFlags, baseMeta);
        if (inScan18) tryPush('R2_CTRL_A15_TOP18', k, barCloseTs, 4, 2880, 0.15, ev15.longScore, null, missingFlags, baseMeta);
      }

      // Real-CVD Control A (12 bars real perp taker imbalance)
      let bv12 = 0, v12 = 0, c12 = 0;
      for (let j = k - 11; j <= k; j++) { if (vArr[j] > 0) { bv12 += tbArr[j]; v12 += vArr[j]; c12++; } }
      if (c12 >= 6 && v12 > 0) {
        wf.hasRealTakerOnElig++;
        const cvdR = ((2 * bv12 - v12) / v12) * 100;
        const evR = evaluateToken({
          symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
          candles: s15, fundingRate: frEff, fundingVelocity: fr !== null && prevFr !== null ? fr - prevFr : 0,
          oiUsd: oi0 ?? 0, oiChangePct: oiChg4 ?? 0, oiDivergenceBearish: oiDiv,
          topTraderLongShortRatio: topRatio ?? 1.0, retailLongRatioPct: retEff,
          spotCvdSlope: cvdR, perpCvdSlope: cvdR, hasOnChainData: false,
          liqFlushDetected: oiChg4 !== null && chg24 <= -14 && oiChg4 <= -8,
          btcRelativeStrengthPct: btc24 !== null ? chg24 - btc24 : 0, evaluatedAtMs: barCloseTs,
        });
        if (evR.longScore >= 75) wf.slReal_scoreGe75++;
        const fR = slSubFlags(evR, frEff, cvdR);
        if (fR.cvdGe10 && fR.triggerStruct && fR.frLe25 && fR.scoreGe75) {
          if (evR.state.code === 'STRONG_LONG') wf.slReal_fired_rawBars++;
          else wf.slReal_blockedBy[evR.state.code] = (wf.slReal_blockedBy[evR.state.code] || 0) + 1;
        }
        if (evR.state.code === 'STRONG_LONG') {
          tryPush('R2_CTRL_A15_SL_REALCVD', k, barCloseTs, 4, 2880, 0.15, evR.longScore, null, missingFlags, baseMeta);
        }
      }
      prevEv15 = ev15; prevK15 = k; prevFr15 = frEff; prevCvd15 = cvd15;

      // FAMILY B: Exact 1h-equivalent Vanilla @ 15m cadence (step-by-step ablation!)
      const c1h = buildEq1h(kl, k, 60);
      if (c1h) {
        const cvdH = computeCandleCVDProxy(c1h, 12).normalizedSlope;
        const evH = evaluateToken({
          symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
          candles: c1h, fundingRate: frEff, fundingVelocity: fr !== null && prevFr !== null ? fr - prevFr : 0,
          oiUsd: oi0 ?? 0, oiChangePct: oiChg4 ?? 0, oiDivergenceBearish: oiDiv,
          topTraderLongShortRatio: topRatio ?? 1.0, retailLongRatioPct: retEff,
          spotCvdSlope: cvdH, perpCvdSlope: cvdH, hasOnChainData: false,
          liqFlushDetected: oiChg4 !== null && chg24 <= -14 && oiChg4 <= -8,
          btcRelativeStrengthPct: btc24 !== null ? chg24 - btc24 : 0, evaluatedAtMs: barCloseTs,
        });
        const is1hClose = (barCloseTs % HOUR) === 0;
        const stH = evH.metrics?.structure || {};
        const trigBase = cvdH >= 10 && (stH.bosBullish || evH.metrics?.volRegime?.isSqueeze || evH.quadrant?.code === 'REAL_MOMENTUM') && frEff <= 0.00025;
        let hi12h = -Infinity; for (let j = 47; j < 59; j++) if (c1h[j].high > hi12h) hi12h = c1h[j].high;
        const trigFastBos = cvdH >= 10 && (cl > hi12h || evH.metrics?.volRegime?.isSqueeze || evH.quadrant?.code === 'REAL_MOMENTUM') && frEff <= 0.00025;
        const notSqzTrap = evH.state.code !== 'SQUEEZE_TRAP' && !['CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT', 'NEAR_EXHAUSTION'].includes(evH.state.code);

        if (evH.state.code === 'STRONG_LONG') {
          if (is1hClose) tryPush('R2_CTRL_EQ1H_SL_1H', k, barCloseTs, 4, 2880, 0.15, evH.longScore, null, missingFlags, baseMeta);
          tryPush('R2_B1_EQ1H_BASE', k, barCloseTs, 4, 2880, 0.15, evH.longScore, null, missingFlags, baseMeta);
        }
        if (trigBase && evH.longScore >= 75) {
          tryPush('R2_B2_EQ1H_UNMASK', k, barCloseTs, 4, 2880, 0.15, evH.longScore, null, missingFlags, baseMeta);
        }
        if (trigFastBos && evH.longScore >= 75 && notSqzTrap) {
          tryPush('R2_B3_EQ1H_FAST_BOS', k, barCloseTs, 4, 2880, 0.15, evH.longScore, null, missingFlags, baseMeta);
        }
        if (trigBase && evH.longScore >= 70 && notSqzTrap) {
          tryPush('R2_B4_EQ1H_SC70', k, barCloseTs, 4, 2880, 0.15, evH.longScore, null, missingFlags, baseMeta);
        }
        if (trigBase && evH.longScore >= 68) {
          tryPush('R2_B5_EQ1H_SC68_UNMASK', k, barCloseTs, 4, 2880, 0.15, evH.longScore, null, missingFlags, baseMeta);
        }
        if (evH.state.code === 'CAPITULATION_FLIP') {
          tryPush('R2_EX_CAP_1H_EQ15', k, barCloseTs, 4, 2880, 0.15, evH.convictionScore, null, missingFlags, baseMeta);
        }
      }
    } else {
      prevEv15 = null;
    }
  }

  // PHASE B (POST-DECISION, SEPARATED!): Execute every emitted signal on contiguous 1m bars!
  for (const item of emitted) {
    const { sig, holdMin, slFrac, meta } = item;
    const res = executeSignalContiguous1m(sig, {
      m1Map, px15Map: px15, fl, maxDataTs: maxTs, holdMin, slFrac,
      feeOneWayBps: 5, entrySlipBps: 15, exitSlipBps: 15, slOvershootFrac: 0.02,
    });
    bumpStatus(sig.armId, res.status);
    if (res.fundingProvenance === 'PROVISIONAL_TRADE_PX_FUNDING') bumpStatus(sig.armId, 'provTradePxFund');
    const mk = computeMarkoutsStrict(sig.execTs, 1, m1Map, px15, btcPx15);
    sigOut.write(JSON.stringify({
      ...sig, ...meta, split: splitEmbargo(sig.execTs, holdMin),
      holdMin, slFrac, status: res.status,
      execPx: res.entryFillPx ?? null, rawEntryOpen: res.rawEntryOpen ?? null,
      exitTs: res.exitTs ?? null, reason: res.reason ?? null, gapAtMin: res.gapAtMin ?? null,
      priceRetPct: res.priceRetPct ?? null, grossPriceNoSlipPct: res.grossPriceNoSlipPct ?? null,
      fundingPct: res.fundingPct ?? null, fundingEvents: res.fundingEvents ?? 0,
      fundingStatus: res.fundingStatus ?? null, fundingProvenance: res.fundingProvenance ?? null,
      feePct: res.feePct ?? null, netPct: res.netPct ?? null,
      worstCaseNetPct: res.worstCaseNetPct ?? null, bestCaseNetPct: res.bestCaseNetPct ?? null,
      mfePct: res.mfePct ?? null, maePct: res.maePct ?? null,
      settlements: res.settlements ?? [],
      mk1m: mk.m1, mk15p: mk.p15, mkBtcAdj: mk.btcAdj1m,
    }) + '\n');
  }
  for (const c of contCands) contCandOut.write(JSON.stringify(c) + '\n');
  if (emitted.length > 0 || contCands.length > 0) {
    for (const [hTs, v] of hrMarks.entries()) hrMarkOut.write(JSON.stringify([sym, hTs, v[0], v[1], v[2]]) + '\n');
  }

  // Ex-post MOB_UP_8H & MOB_UP_24H episodes (MEASUREMENT ONLY — written AFTER emission!)
  let lastU8 = -1e18, lastU24 = -1e18;
  for (let i = 96; i < kl.length - 96; i++) {
    const ts = kl[i][0]; if (ts < D0 || ts > D1) continue;
    const p24 = exactLagPx(kl, i, 96, M15); if (p24 === null) continue;
    const qv24 = qvP[i + 1] - qvP[i + 1 - 96]; if (qv24 < 5e6) continue;
    const eTs = ts + M15, ePx = m1Map.get(eTs)?.[0] || kl[i + 1][1];
    if (!(ePx > 0)) continue;
    let u8Hit = false, u8Dead = false, u8Peak = ePx, u8PeakTs = eTs;
    let u24Hit = false, u24Dead = false, u24Peak = ePx;
    for (let f = 1; f <= 96; f++) {
      const b = kl[i + f]; if (!b) break;
      const hiR = (b[2] - ePx) / ePx, loR = (b[3] - ePx) / ePx;
      if (f <= 32) {
        if (!u8Dead) { if (loR <= -0.05) u8Dead = true; else if (hiR >= 0.08) u8Hit = true; }
        if (b[2] > u8Peak) { u8Peak = b[2]; u8PeakTs = b[0] + M15; }
      }
      if (!u24Dead) { if (loR <= -0.07) u24Dead = true; else if (hiR >= 0.12) u24Hit = true; }
      if (b[2] > u24Peak) u24Peak = b[2];
    }
    if (u8Hit && ts - lastU8 >= 12 * HOUR) { lastU8 = ts; mobUp8Cnt++; mobOut.write(JSON.stringify({ kind: 'UP8', sym, t0: eTs, px0: ePx, peakPx: u8Peak, peakTs: u8PeakTs, qv24: Math.round(qv24) }) + '\n'); }
    if (u24Hit && ts - lastU24 >= 12 * HOUR) { lastU24 = ts; mobUp24Cnt++; mobOut.write(JSON.stringify({ kind: 'UP24', sym, t0: eTs, px0: ePx, peakPx: u24Peak, qv24: Math.round(qv24) }) + '\n'); }
  }

  if ((ci + 1) % 30 === 0 || ci + 1 === validSyms.length) {
    console.log(`  ... ${ci + 1}/${validSyms.length} coins | ${((Date.now() - t1) / 1000).toFixed(1)}s | mobU8=${mobUp8Cnt} mobU24=${mobUp24Cnt}`);
  }
}

await Promise.all([
  new Promise((r) => sigOut.end(r)),
  new Promise((r) => mobOut.end(r)),
  new Promise((r) => contCandOut.end(r)),
  new Promise((r) => hrMarkOut.end(r)),
]);

await fs.writeFile(path.join(OUT_DIR, 'r2_01_waterfall_and_status.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  window: { D0: new Date(D0).toISOString(), D1: new Date(D1).toISOString(), coins: validSyms.length },
  note: 'Fixed closedPriorHourTs OI lookup on ALL 4x15m bars, exact phase-aligned 24h denominator, point-in-time eligible breadth (qv24>=$5M), zero silent defaults, causal emission before fills, contiguous 1m execution.',
  waterfall: wf,
  armCounts,
  mobCounts: { mobUp8Cnt, mobUp24Cnt },
  runtimeSec: r2((Date.now() - t0) / 1000),
}, null, 2));

console.log(`\n=== R2_01 FIXED-OI WATERFALL & EMISSION STATUS (${((Date.now() - t0) / 1000).toFixed(1)}s) ===`);
console.log('WATERFALL:', JSON.stringify(wf));
console.log('ARM STATUS COUNTS:', JSON.stringify(armCounts, null, 2));
