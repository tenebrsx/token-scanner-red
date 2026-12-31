/**
 * r3_01_strong_short_lab.mjs — Round 3 Strictly Isolated STRONG_SHORT Research (Causal Failed Continuation)
 *
 * Uses exact audited `v2_harness.mjs` (11/11 tests incl. C-LAB-05 fixed!):
 *   - Causal cooldown decoupled from future fills
 *   - Contiguous 1m execution (SL before TP, gap-open fill, 0.40% RT + 2% SL overshoot)
 *   - Fixed-quantity settlement-time funding (LONG pays positive, SHORT RECEIVES positive!)
 *   - Phase-exact BTC-adjusted excess markouts (short excess = r_short - (-r_btc) = r_short + r_btc!)
 *   - ZERO silent defaults; fixed closedPriorHourTs OI lookup; point-in-time eligible breadth
 *   - Anti-squeeze rule: NO shorting negative-funding active pumps; causal failed-continuation / rollover!
 *   - Preserves ALL tested arms (incl. failures) in experiment_registry.jsonl + writes v2_1/results/r3_01_short_summary.json.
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
  clamp, mean, med, r2, r3, r4,
  closedPriorHourTs, exactLagPx, createCausalEmitter,
  parseFunding, lastFundingAsOf,
  executeSignalContiguous1m, computeMarkoutsStrict,
  simulateMtmPortfolio, pairedDateBlockBootstrap, coinClusterBootstrapMean, episodeStats5d, makeRng,
} from '../../v2/v2_harness.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const OUT_DIR = path.join(LAB, 'v2_1/results');
const REGISTRY = path.join(LAB, 'experiment_registry.jsonl');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');
await fs.mkdir(OUT_DIR, { recursive: true });

const D0 = Date.UTC(2025, 6, 1), D1 = Date.UTC(2026, 11, 25, 23, 59);
const SPLIT_TRAIN_END = Date.UTC(2026, 2, 30), SPLIT_DEV_START = Date.UTC(2026, 3, 1);
const SPLIT_DEV_END = Date.UTC(2026, 6, 30), SPLIT_HOLD_START = Date.UTC(2026, 7, 1);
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
  const st = k - nH * 4 + 1; if (st < 0 || kl[k][0] - kl[st][0] !== (nH * 4 - 1) * M15) return null;
  const out = new Array(nH);
  for (let h = 0; h < nH; h++) {
    const i0 = st + h * 4;
    let hi = kl[i0][2], lo = kl[i0][3], v = 0;
    for (let j = 0; j < 4; j++) { const b = kl[i0 + j]; if (b[2] > hi) hi = b[2]; if (b[3] < lo) lo = b[3]; v += b[5] || 0; }
    out[h] = { time: kl[i0][0], open: kl[i0][1], high: hi, low: lo, close: kl[i0 + 3][4], volume: v };
  }
  return out;
}

// Verify frozen manifest before running
const manifest = await readJson(path.join(LAB, 'frozen_manifest.json'));
for (const entry of manifest.files) {
  if (entry.missing) continue;
  const h = crypto.createHash('sha256').update(await fs.readFile(path.join(ROOT, entry.path))).digest('hex');
  if (h !== entry.sha256) throw new Error(`Frozen hash mismatch: ${entry.path}`);
}

const t0 = Date.now();
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
  if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
}
const syms = [...sSet].sort();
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

console.log(`R3 Pass 1: BTC + eligible breadth across ${syms.length} symbols...`);
const btcRaw = [];
for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m/BTCUSDT.json')); if (Array.isArray(k)) btcRaw.push(...k); }
const btc15 = dedupeSort15m(btcRaw);
const btcPx15 = new Map(btc15.map((r) => [r[0], r[4]]));
const eligBr = new Map(), top18Map = new Map(), validSyms = [];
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
    const p24 = exactLagPx(kl, i, 96, M15); if (p24 === null) continue;
    if (qvP[i + 1] - qvP[i + 1 - 96] < 5e6) continue;
    const ch = ((kl[i][4] - p24) / p24) * 100;
    let b = eligBr.get(ts); if (!b) { b = { n: 0, up: 0, fl: 0 }; eligBr.set(ts, b); }
    b.n++; if (ch > 0) b.up++; if (ch <= -8) b.fl++;
    const ac = Math.abs(ch);
    if (ac >= 8) {
      let a = top18Map.get(ts); if (!a) { a = []; top18Map.set(ts, a); }
      if (a.length < 18 || ac > a[a.length - 1]) { a.push(ac); a.sort((x, y) => y - x); if (a.length > 18) a.length = 18; }
    }
  }
}
const cut18At = (ts) => { const a = top18Map.get(ts); return a && a.length >= 18 ? a[17] : 0; };
console.log(`R3 Pass 1 done (${((Date.now() - t0) / 1000).toFixed(1)}s): ${validSyms.length} clean perps.`);

async function loadCoin1m(sym, kl15, idx15) {
  const m1Map = new Map();
  const tbArr = new Float64Array(kl15.length), vArr = new Float64Array(kl15.length);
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

const byArm = new Map();
const hourlyMarks = new Map();
const epsBySymDn8 = new Map();
let totalDn8 = 0;
const wf = { ss_all: 0, ss_cvd: 0, ss_score: 0, ss_fr: 0, ss_blockedBy: {}, ss_fired: 0 };
const rnd = makeRng(2026122903);
const pushSig = (armId, rec) => {
  let a = byArm.get(armId); if (!a) { a = []; byArm.set(armId, a); }
  a.push(rec);
};
const contPool = [];

console.log(`R3 Pass 2: Causal SHORT emission + contiguous 1m execution...`);
const t1 = Date.now();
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
  const qvP = new Float64Array(kl.length + 1), trArr = new Float64Array(kl.length), atrArr = new Float64Array(kl.length), ema8 = new Float64Array(kl.length);
  let trSum = 0;
  for (let i = 0; i < kl.length; i++) {
    const c = kl[i][4];
    qvP[i + 1] = qvP[i] + kl[i][6];
    const tr = i === 0 ? kl[i][2] - kl[i][3] : Math.max(kl[i][2] - kl[i][3], Math.abs(kl[i][2] - kl[i - 1][4]), Math.abs(kl[i][3] - kl[i - 1][4]));
    trArr[i] = tr; trSum += tr; if (i >= 14) trSum -= trArr[i - 14]; atrArr[i] = i >= 13 ? trSum / 14 : tr;
    ema8[i] = i === 0 ? c : (2 / 9) * c + (7 / 9) * ema8[i - 1];
  }
  const fl = parseFunding(await readJson(path.join(FDIR, `${sym}.json`)));
  const { m1Map, tbArr, vArr, maxTs } = await loadCoin1m(sym, kl, idx15);

  const emitter = createCausalEmitter();
  const emitted = [];
  let watchFailUntil = -1, watchLhUntil = -1, watchPeakHi = 0;
  const tryPush = (armId, k, barCloseTs, cdH, holdMin, slFrac, score, missingFlags, meta = {}) => {
    const sig = emitter.tryEmit({ armId, sym, dir: -1, barOpenTs: kl[k][0], barCloseTs, cooldownMs: cdH * HOUR, score, missingFlags });
    if (sig) emitted.push({ sig, holdMin, slFrac, meta });
  };

  for (let k = 240; k < kl.length - 4; k++) {
    const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 96]; if (qv24 < 5e6) continue;
    const p24 = exactLagPx(kl, k, 96, M15); if (p24 === null) continue;
    const [, , h, l, cl] = kl[k];
    const barCloseTs = ts + M15;
    const chg24 = ((cl - p24) / p24) * 100;
    const atrPct = cl > 0 && atrArr[k] > 0 ? (atrArr[k] / cl) * 100 : 1.5;
    const ret4b = kl[k - 4][4] > 0 && ts - kl[k - 4][0] === 4 * M15 ? ((cl - kl[k - 4][4]) / kl[k - 4][4]) * 100 : null;
    const clv = (h - l) > 1e-12 ? (cl - l) / (h - l) : 0.5;
    const inScan18 = Math.abs(chg24) >= cut18At(ts);
    const mTs = closedPriorHourTs(ts);
    const oi0 = Number.isFinite(+oi[mTs]) && +oi[mTs] > 0 ? +oi[mTs] : null;
    const oi4 = Number.isFinite(+oi[mTs - 4 * HOUR]) && +oi[mTs - 4 * HOUR] > 0 ? +oi[mTs - 4 * HOUR] : null;
    const oiChg4 = oi0 !== null && oi4 !== null ? ((oi0 - oi4) / oi4) * 100 : null;
    const whVal = +wh[mTs], topRatio = Number.isFinite(whVal) && whVal > 0 ? whVal : null;
    const rtVal = +rt[mTs], retailPct = Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : null;
    const fInfo = lastFundingAsOf(fl, ts);
    const fr = fInfo.found ? fInfo.rate : null, frBps = fr !== null ? fr * 10000 : null, prevFr = fInfo.prevRate ?? fr;
    const bNow = btcPx15.get(ts), b24 = btcPx15.get(ts - DAY);
    const btc24 = bNow > 0 && b24 > 0 ? ((bNow - b24) / b24) * 100 : null;
    const br = eligBr.get(ts);
    const flPct = br && br.n >= 20 ? (br.fl / br.n) * 100 : null;
    const grBrPct = br && br.n >= 20 ? (br.up / br.n) * 100 : null;
    const rImb1 = vArr[k] > 0 ? ((2 * tbArr[k] - vArr[k]) / vArr[k]) * 100 : null;
    let bv4p = 0, v4p = 0, cnt4p = 0;
    for (let j = k - 4; j <= k - 1; j++) if (vArr[j] > 0) { bv4p += tbArr[j]; v4p += vArr[j]; cnt4p++; }
    const takerShift = rImb1 !== null && cnt4p >= 2 && v4p > 0 ? rImb1 - ((2 * bv4p - v4p) / v4p) * 100 : null;

    let hi12 = -Infinity, lo12 = Infinity, hi16 = -Infinity, lo4 = Infinity, hi96 = -Infinity, lo96 = Infinity;
    for (let j = k - 12; j < k; j++) { if (kl[j][2] > hi12) hi12 = kl[j][2]; if (kl[j][3] < lo12) lo12 = kl[j][3]; }
    for (let j = k - 16; j < k; j++) if (kl[j][2] > hi16) hi16 = kl[j][2];
    for (let j = k - 4; j < k; j++) if (kl[j][3] < lo4) lo4 = kl[j][3];
    for (let j = k - 96; j < k; j++) { if (kl[j][2] > hi96) hi96 = kl[j][2]; if (kl[j][3] < lo96) lo96 = kl[j][3]; }
    const range96Pct = lo96 > 0 ? ((hi96 - lo96) / lo96) * 100 : 0;

    const missingFlags = [];
    if (oiChg4 === null) missingFlags.push('NO_OI');
    if (btc24 === null) missingFlags.push('NO_BTC');
    if (grBrPct === null) missingFlags.push('NO_BREADTH');
    if (fr === null) missingFlags.push('NO_FUNDING');

    const meta = { qv24: Math.round(qv24), tier: liqTier(qv24), chg24: r2(chg24), btc24: r2(btc24), grBrPct: r2(grBrPct), frBps: r2(frBps), oiChg4: r2(oiChg4), inScan18, ym: ymOf(ts) };

    // Random eligible SHORT control
    if (rnd() < 0.0007) tryPush('R3_CTRL_RAND_ELIG_S', k, barCloseTs, 6, 2880, 0.15, 0, missingFlags, meta);

    // Simple independent SHORT alternatives
    if (fr !== null && frBps >= 2 && rnd() < 0.01) tryPush('R3_ALT_FRPOS_ONLY', k, barCloseTs, 6, 2880, 0.15, frBps, missingFlags, meta);
    if (chg24 >= 12 && ret4b !== null && ret4b >= 2 * atrPct) {
      tryPush('R3_ALT_PUMP_ONLY', k, barCloseTs, 6, 2880, 0.15, ret4b / atrPct, missingFlags, meta);
      if (clv <= 0.35) tryPush('R3_ALT_UPPER_WICK', k, barCloseTs, 6, 2880, 0.15, ret4b / atrPct, missingFlags, meta);
    }
    if (rImb1 !== null && rImb1 <= -15 && clv <= 0.35 && rnd() < 0.015) tryPush('R3_ALT_FLOW_SELL', k, barCloseTs, 6, 2880, 0.15, -rImb1, missingFlags, meta);

    // Family S-A: Causal Failed Continuation / Upthrust Rollover (ANTI-SQUEEZE: fr >= 0!)
    if (fr !== null && fr >= 0 && chg24 >= 8 && h >= hi12 && cl < hi12 && clv <= 0.35 && rImb1 !== null && rImb1 <= -10 && takerShift !== null && takerShift <= -10) {
      tryPush('R3_SA1_FAIL_CONT_BASE', k, barCloseTs, 6, 2880, 0.15, -takerShift, missingFlags, meta);
      if (frBps >= 1 && oiChg4 !== null && oiChg4 >= 0) tryPush('R3_SA2_FAIL_CONT_FRPOS_OIB', k, barCloseTs, 6, 2880, 0.15, -takerShift, missingFlags, meta);
      if ((btc24 !== null && btc24 <= 0) || (grBrPct !== null && grBrPct <= 45)) tryPush('R3_SA3_FAIL_CONT_BROAD_WEAK', k, barCloseTs, 6, 2880, 0.15, -takerShift, missingFlags, meta);
    }
    // Continuous failed-continuation pool (cooldown 0 -> TRAIN-frozen threshold!)
    if (fr !== null && fr >= 0 && chg24 >= 5 && cl < hi12 && clv <= 0.45 && rImb1 !== null && takerShift !== null) {
      const frPosZ = clamp(frBps / 5, 0, 2);
      const sellShiftZ = clamp(-takerShift / 25, -2, 2);
      const rejZ = clamp((0.45 - clv) / 0.45, 0, 1.5);
      const oiBuildZ = oiChg4 !== null ? clamp(oiChg4 / 8, -0.5, 1.5) : 0;
      const weakBrZ = grBrPct !== null ? clamp((50 - grBrPct) / 30, -1, 1.5) : 0;
      const contSc = frPosZ + sellShiftZ + rejZ + oiBuildZ + weakBrZ;
      if (contSc >= 2.8) {
        const cSig = emitter.tryEmit({ armId: 'R3_SA4_POOL', sym, dir: -1, barOpenTs: ts, barCloseTs, cooldownMs: 0, score: r3(contSc), missingFlags });
        if (cSig) {
          const res = executeSignalContiguous1m(cSig, { m1Map, px15Map: px15, fl, maxDataTs: maxTs, holdMin: 2880, slFrac: 0.15 });
          if (res.status === 'EXECUTED') contPool.push({ ...cSig, ...meta, contSc: r3(contSc), split: splitEmbargo(cSig.execTs, 2880), entryFillPx: res.entryFillPx, exitTs: res.exitTs, status: res.status, reason: res.reason, maePct: res.maePct, priceRetPct: res.priceRetPct, fundingPct: res.fundingPct, feePct: res.feePct, netPct: res.netPct, settlements: res.settlements || [] });
        }
      }
    }

    // Family S-B: Lower-High Post-Pump Breakdown Rollover (2-stage causal!)
    if (fr !== null && fr >= 0 && range96Pct >= 25 && h >= hi16) { watchLhUntil = k + 24; watchPeakHi = h; }
    if (k <= watchLhUntil && h < watchPeakHi && cl < lo4 && clv <= 0.35 && rImb1 !== null && rImb1 <= -10 && fr !== null && fr >= 0) {
      watchLhUntil = -1;
      tryPush('R3_SB1_LH_ROLLOVER', k, barCloseTs, 6, 2880, 0.15, -rImb1, missingFlags, meta);
      if (frBps >= 1) tryPush('R3_SB2_LH_ROLLOVER_FR_CROWD', k, barCloseTs, 6, 2880, 0.15, -rImb1, missingFlags, meta);
      if (btc24 !== null && btc24 <= -1.5) tryPush('R3_SB3_LH_ROLLOVER_BTC_BEAR', k, barCloseTs, 6, 2880, 0.15, -rImb1, missingFlags, meta);
      if (oiChg4 !== null && oiChg4 >= 3) tryPush('R3_SB4_LH_ROLLOVER_OI_BUILD', k, barCloseTs, 6, 2880, 0.15, -rImb1, missingFlags, meta);
    }

    // Family S-C: Early WATCH->CONFIRM failed pump (multi-horizon 24h / 48h / 72h!) + crowded overext + bear rel-weakness!
    if (fr !== null && fr >= 0 && chg24 >= 8 && ret4b !== null && ret4b >= 2 * atrPct) watchFailUntil = k + 12;
    if (k <= watchFailUntil && cl < kl[k - 1][3] && clv <= 0.35 && rImb1 !== null && rImb1 <= -10 && takerShift !== null && takerShift < 0) {
      watchFailUntil = -1;
      tryPush('R3_SC1_WATCH_FAIL_24H', k, barCloseTs, 6, 1440, 0.15, -takerShift, missingFlags, meta);
      tryPush('R3_SC1_WATCH_FAIL_48H', k, barCloseTs, 6, 2880, 0.15, -takerShift, missingFlags, meta);
      tryPush('R3_SC1_WATCH_FAIL_72H', k, barCloseTs, 6, 4320, 0.15, -takerShift, missingFlags, meta);
    }
    if (chg24 >= 15 && fr !== null && frBps >= 1.5 && cl < ema8[k] && rImb1 !== null && rImb1 <= -15 && oiChg4 !== null && oiChg4 >= 0) {
      tryPush('R3_SC2_OVRXT_CROWD_ROLL', k, barCloseTs, 6, 2880, 0.15, -rImb1, missingFlags, meta);
    }
    if (btc24 !== null && btc24 <= -2 && chg24 <= -3 && chg24 > -15 && cl < lo12 && clv <= 0.30 && rImb1 !== null && rImb1 <= -15 && fr !== null && fr >= 0) {
      tryPush('R3_SC3_BEAR_RELWEAK_BRK', k, barCloseTs, 6, 2880, 0.15, -rImb1, missingFlags, meta);
    }

    // Frozen Vanilla STRONG_SHORT controls (15m native & EQ1H @ 1h!)
    if (Math.abs(chg24) >= 8) {
      const s15 = new Array(60);
      for (let j = 0; j < 60; j++) { const b = kl[k - 59 + j]; s15[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 }; }
      const cvd15 = computeCandleCVDProxy(s15, 12).normalizedSlope;
      let peakOi = oi0 ?? 0;
      if (oi0 !== null) for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (Number.isFinite(v) && v > peakOi) peakOi = v; }
      let l4H = -Infinity, pH = -Infinity;
      for (let j = k - 15; j <= k; j++) if (kl[j][2] > l4H) l4H = kl[j][2];
      for (let j = k - 47; j <= k - 16; j++) if (kl[j][2] > pH) pH = kl[j][2];
      const oiDiv = oi0 !== null && l4H > pH && oi0 < peakOi * 0.96;
      const frEff = fr ?? 0, retEff = retailPct ?? (frEff > 0.0003 ? 67 : frEff < -0.001 ? 34 : 50);
      const ev15 = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
        candles: s15, fundingRate: frEff, fundingVelocity: fr !== null && prevFr !== null ? fr - prevFr : 0,
        oiUsd: oi0 ?? 0, oiChangePct: oiChg4 ?? 0, oiDivergenceBearish: oiDiv,
        topTraderLongShortRatio: topRatio ?? 1.0, retailLongRatioPct: retEff,
        spotCvdSlope: cvd15, perpCvdSlope: cvd15, hasOnChainData: false,
        liqFlushDetected: oiChg4 !== null && chg24 <= -14 && oiChg4 <= -8,
        btcRelativeStrengthPct: btc24 !== null ? chg24 - btc24 : 0, evaluatedAtMs: barCloseTs,
      });
      if (ev15.shortScore >= 75) wf.ss_score++;
      if (cvd15 <= -10) wf.ss_cvd++;
      if (frEff >= -0.00025) wf.ss_fr++;
      if (ev15.state.code === 'STRONG_SHORT') {
        wf.ss_fired++;
        tryPush('R3_CTRL_A15_SS', k, barCloseTs, 4, 2880, 0.15, ev15.shortScore, missingFlags, meta);
        if (inScan18) tryPush('R3_CTRL_A15_SS_TOP18', k, barCloseTs, 4, 2880, 0.15, ev15.shortScore, missingFlags, meta);
      } else if (ev15.state.code === 'FLIP_SHORT') {
        tryPush('R3_CTRL_A15_FS', k, barCloseTs, 4, 2880, 0.15, ev15.shortScore, missingFlags, meta);
      }
      if (ev15.shortScore >= 75 && cvd15 <= -10 && ev15.state.code !== 'STRONG_SHORT') {
        wf.ss_all++; wf.ss_blockedBy[ev15.state.code] = (wf.ss_blockedBy[ev15.state.code] || 0) + 1;
      }

      if ((barCloseTs % HOUR) === 0) {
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
          if (evH.state.code === 'STRONG_SHORT') tryPush('R3_CTRL_EQ1H_SS_1H', k, barCloseTs, 4, 2880, 0.15, evH.shortScore, missingFlags, meta);
        }
      }
    }
  }

  // Execute all emitted signals on contiguous 1m bars!
  for (const item of emitted) {
    const { sig, holdMin, slFrac, meta } = item;
    const res = executeSignalContiguous1m(sig, { m1Map, px15Map: px15, fl, maxDataTs: maxTs, holdMin, slFrac });
    const mk = computeMarkoutsStrict(sig.execTs, -1, m1Map, px15, btcPx15);
    pushSig(sig.armId, {
      ...sig, ...meta, split: splitEmbargo(sig.execTs, holdMin), holdMin, slFrac,
      status: res.status, execPx: res.entryFillPx ?? null, entryFillPx: res.entryFillPx ?? null,
      rawEntryOpen: res.rawEntryOpen ?? null, exitTs: res.exitTs ?? null, reason: res.reason ?? null,
      maePct: res.maePct ?? null, priceRetPct: res.priceRetPct ?? null,
      fundingPct: res.fundingPct ?? null, feePct: res.feePct ?? null, netPct: res.netPct ?? null,
      worstCaseNetPct: res.worstCaseNetPct ?? null, settlements: res.settlements ?? [],
      mkBtcAdj24: mk.btcAdj1m[1440] ?? null,
    });
  }

  // Build hourly marks if coin has any signals
  if (emitted.length > 0 || contPool.some((c) => c.sym === sym)) {
    const mp = new Map();
    for (let i = 0; i < kl.length; i++) {
      const ts = kl[i][0]; if (ts < D0 - DAY || ts > D1 + 3 * DAY) continue;
      const hTs = Math.floor(ts / HOUR) * HOUR;
      const ex = mp.get(hTs);
      if (!ex) mp.set(hTs, [kl[i][4], kl[i][3], kl[i][2]]);
      else { ex[0] = kl[i][4]; if (kl[i][3] < ex[1]) ex[1] = kl[i][3]; if (kl[i][2] > ex[2]) ex[2] = kl[i][2]; }
    }
    hourlyMarks.set(sym, mp);
  }

  // Ex-post MOB_DN_8H episodes (measurement only!)
  let lastD8 = -1e18;
  for (let i = 96; i < kl.length - 36; i++) {
    const ts = kl[i][0]; if (ts < D0 || ts > D1) continue;
    if (qvP[i + 1] - qvP[i + 1 - 96] < 5e6) continue;
    const eTs = ts + M15, ePx = m1Map.get(eTs)?.[0] || kl[i + 1][1];
    if (!(ePx > 0)) continue;
    let hit = false, dead = false;
    for (let f = 1; f <= 32; f++) {
      const b = kl[i + f]; if (!b) break;
      if (!dead) { if ((b[2] - ePx) / ePx >= 0.05) dead = true; else if ((b[3] - ePx) / ePx <= -0.08) hit = true; }
    }
    if (hit && ts - lastD8 >= 12 * HOUR) {
      lastD8 = ts; totalDn8++;
      let a = epsBySymDn8.get(sym); if (!a) { a = []; epsBySymDn8.set(sym, a); }
      a.push({ epId: `D8:${sym}:${eTs}`, t0: eTs, px0: ePx });
    }
  }
  if ((ci + 1) % 45 === 0 || ci + 1 === validSyms.length) console.log(`  ... ${ci + 1}/${validSyms.length} coins | ${((Date.now() - t1) / 1000).toFixed(1)}s | mobD8=${totalDn8}`);
}

// Add TRAIN-frozen continuous SA4 plateau arms (apply 6h cooldown AFTER threshold!)
const applyCd = (arr, cdMs = 6 * HOUR) => {
  const s = [...arr].sort((a, b) => a.execTs - b.execTs || a.sym.localeCompare(b.sym));
  const last = new Map(), out = [];
  for (const r of s) { if (last.has(r.sym) && r.execTs - last.get(r.sym) < cdMs) continue; last.set(r.sym, r.execTs); out.push(r); }
  return out;
};
for (const th of [3.0, 3.5, 4.0, 4.5]) {
  byArm.set(`R3_SA4_CONT_GE_${th.toFixed(1)}`, applyCd(contPool.filter((c) => c.contSc >= th)));
}

// Evaluate ALL SHORT arms with C-LAB-05-fixed hourly MTM portfolio!
const regBefore = (await fs.readFile(REGISTRY, 'utf8')).trim().split('\n').filter(Boolean).length;
const armIds = [...byArm.keys()].sort();
const nTrials = regBefore + armIds.length;
const baseOpts = { D0, D1, hourlyMarksBySym: hourlyMarks, startCash: 1000, slotFrac: 0.05, maxConc: 20, maxGrossLev: 1.0, feeOneWayBps: 5, nTrialsForDsr: nTrials };

const randP = simulateMtmPortfolio((byArm.get('R3_CTRL_RAND_ELIG_S') || []).filter((x) => x.status === 'EXECUTED'), baseOpts);
const ssP = simulateMtmPortfolio((byArm.get('R3_CTRL_A15_SS') || []).filter((x) => x.status === 'EXECUTED'), baseOpts);
function mapDn8(sigs) {
  const m = new Map();
  for (const s of sigs) {
    const eps = epsBySymDn8.get(s.sym); if (!eps) continue;
    let lo = 0, hi = eps.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (eps[mid].t0 <= s.execTs) lo = mid + 1; else hi = mid; }
    const idx = lo - 1; if (idx < 0) continue;
    const ep = eps[idx], lag = (s.execTs - ep.t0) / M1;
    if (lag < 0 || lag > 480) continue;
    const prev = m.get(ep.epId);
    if (!prev || s.execTs < prev.execTs) m.set(ep.epId, { execTs: s.execTs, lag, px: s.rawEntryOpen || s.entryFillPx || ep.px0 });
  }
  return m;
}
const epSS = mapDn8(byArm.get('R3_CTRL_A15_SS') || []);

console.log(`\n=== R3 STRONG_SHORT RESULTS (5% slot x 20 = 1.0x gross, C-LAB-05 fixed, N_trials=${nTrials}) ===`);
console.log('SS WATERFALL:', JSON.stringify(wf));
const summary = [];
const regLines = [];
for (const armId of armIds) {
  const all = byArm.get(armId) || [];
  const ex = all.filter((x) => x.status === 'EXECUTED');
  const p = simulateMtmPortfolio(ex, baseOpts);
  const pk = simulateMtmPortfolio(ex, { ...baseOpts, killDdPct: 15 });
  const p2x = simulateMtmPortfolio(ex, { ...baseOpts, extraRtFeePct: 0.40, extraSlSlipPct: 2.0 });
  const top10 = new Set([...p.symPnlUsd.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const px10 = simulateMtmPortfolio(ex, { ...baseOpts, dropSyms: top10 });
  const ep = episodeStats5d(ex);
  const cl = coinClusterBootstrapMean(ex, { B: 1000, seed: 6100 });
  const b24 = r3(mean(ex.map((x) => x.mkBtcAdj24).filter(Number.isFinite)));
  const bR = pairedDateBlockBootstrap(p.dailyRets, randP.dailyRets, { B: 2000, blockLen: 14, seed: 6201 });
  const em = mapDn8(all);
  const bothSS = [...em.keys()].filter((k) => epSS.has(k));
  const lagDeltas = bothSS.map((k) => em.get(k).lag - epSS.get(k).lag);
  const bySplit = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const a = ex.filter((x) => x.split === sp);
    bySplit[sp] = { n: a.length, avg: a.length ? r3(mean(a.map((x) => x.netPct))) : null };
  }
  const byM = {}; for (const x of ex) (byM[x.ym] ||= []).push(x.netPct);
  const posM = `${Object.values(byM).filter((a) => mean(a) > 0).length}/${Object.keys(byM).length}`;
  const rec = {
    armId, emitted: all.length, executed: ex.length, gap: all.filter((x) => x.status === 'CENSORED_GAP').length,
    wrPct: ex.length ? r2(ex.filter((x) => x.netPct > 0).length / ex.length * 100) : 0,
    avgPct: r3(mean(ex.map((x) => x.netPct))), fundAvgPct: r3(mean(ex.map((x) => x.fundingPct))), btcAdj24h: b24,
    coinCluster: cl, ep5d: ep,
    mtm: { finalEq: p.finalEq, dPF: p.dollarPF, pPF: p.pctPF, DDc: p.maxDDcPct, DDw: p.maxDDwPct, sr: p.srAnn, dsrPct: p.dsrPct, kill15: pk.killed, s2xEq: p2x.finalEq, ex10Eq: px10.finalEq },
    bootVsRand: bR,
    epDN8: { captured: em.size, recallPct: r2(em.size / totalDn8 * 100), lagP50: r2(med([...em.values()].map((x) => x.lag))), bothSS: bothSS.length, lagDeltaSSMed: r2(med(lagDeltas)) },
    bySplit, posMonths: posM,
  };
  summary.push(rec);
  regLines.push(JSON.stringify({ stage: 'R3_STRONG_SHORT_ROUND3', ...rec, loggedAt: new Date().toISOString() }));
  console.log(
    `  ${armId.padEnd(28)} ex=${String(ex.length).padStart(5)} pN=${String(p.n).padStart(4)} avg=${String(rec.avgPct).padStart(6)}% f=${String(rec.fundAvgPct).padStart(5)}% ` +
    `b24=${String(b24).padStart(6)}% Eq=$${String(p.finalEq).padStart(7)} dPF=${String(p.dollarPF).padStart(4)} DDw=${String(p.maxDDwPct).padStart(5)}% SR=${String(p.srAnn).padStart(5)} ` +
    `2x=$${String(p2x.finalEq).padStart(7)} EX10=$${String(px10.finalEq).padStart(7)} tEp=${String(ep.tEp).padStart(5)} posM=${posM.padStart(5)} kill=${pk.killed ? 'Y' : 'N'}`
  );
}

await fs.writeFile(path.join(OUT_DIR, 'r3_01_short_summary.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  priorMiningFlag: 'PREVIOUSLY_MINED_18M_PH156_212',
  totalTrialsForDsr: nTrials,
  totalDn8Episodes: totalDn8,
  waterfallSS: wf,
  results: summary,
}, null, 2));
await fs.appendFile(REGISTRY, regLines.join('\n') + '\n');
console.log(`\nDONE! (${((Date.now() - t0) / 1000).toFixed(1)}s) Wrote v2_1/results/r3_01_short_summary.json & appended ${regLines.length} arms (total N=${nTrials}).`);
