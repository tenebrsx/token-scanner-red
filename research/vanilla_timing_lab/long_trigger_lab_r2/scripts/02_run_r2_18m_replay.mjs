/**
 * 02_run_r2_18m_replay.mjs — Queued Single-Process R2 18M Replay (<= 1 GB heap, bounded RAM)
 *
 * Stage-checkpointed architecture so peak JS heap stays < ~300 MB:
 *   Stage 1: Sequential coin-by-coin (1..184) exact 1m replay -> writes compact per-arm
 *            gzipped trade+mark checkpoints into results/_ckpt_r2/<arm>.jsonl.gz and
 *            updates results/r2_stage_status.json every 20 coins (memory guard checks RSS/heap!).
 *   Stage 2: Loads ONE arm checkpoint at a time -> runs primary MTM_ADVERSE_LOW kill,
 *            MTM_CLOSE kill, UNCAPPED diagnostics, EX-TOP-10, 2x stress, fixed-$100 diag,
 *            episode matching, matched-random control, splits, monthly, DSR, and Test 1
 *            causal TRAIN-frozen matched-frequency slice -> writes results/02_r2_18m_replay_summary.json
 *            and removes temporary results/_ckpt_r2/ files on clean completion.
 *
 * Preserves ALL 3 preregistered tests, baselines/controls, exact causal arithmetic,
 * closed candles only, next executable 1m open, SL-first/gap/overshoot, verified funding,
 * pure directional net (price+fee) vs carry-inclusive net, and censor guards.
 */
import fs from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';
import {
  M1, M15, HOUR, DAY,
  splitOf18m, clamp, ramp, mean, std, med, r2, r3,
  parseFundingList, buildFundingPrefix, lastFundingCausal,
  weightedAvailable, dsrPct, clusteredTStat, makeRng,
} from '../../long_trigger_lab_r1/scripts/lib_long_lab.mjs';
import {
  computeCausalStructSlDist,
  evalDemandPersistConfirm,
  evalOverstretchAndRR,
  sim1mExitVariant,
  simulatePortfolioR2,
} from './lib_long_lab_r2.mjs';

if (!process.argv.includes('--headroom-verified')) {
  console.error('REFUSED: pass --headroom-verified ONLY after confirming Short R2 finished and Mac RAM/disk headroom is healthy.');
  process.exit(2);
}

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const R1_OUT = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r1/results');
const R2 = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r2');
const OUT = path.join(R2, 'results');
const CKPT_DIR = path.join(OUT, '_ckpt_r2');
const STATUS_FP = path.join(OUT, 'r2_stage_status.json');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');

const D0 = Date.UTC(2025, 6, 1, 0, 0, 0);
const D1 = Date.UTC(2026, 11, 25, 23, 45, 0);
const N_DAYS = 543;
const MIN_QV24 = 5_000_000;
const DEDUP_MS = 12 * HOUR;
const MAX_HEAP_MB = 850;
const MAX_RSS_MB = 980;

const ARMS = [
  'A4_BASE_E0', 'BASE_SIMPLE_MOM_E0',
  'T1_PERSIST_W4', 'T1_HOLD_NO_CAP', 'T1_PERSIST_W2', 'T1_PERSIST_W8',
  'T2_STRETCH_RR', 'T2_BLIND_SCORE74', 'T2_Z15_RR15', 'T2_Z25_RR15', 'T2_Z20_RR12', 'T2_Z20_RR20',
  'E1_TIME_24H_SL10', 'E2_STRUCT_ATR_TRAIL', 'E2_TRAIL_R10', 'E2_TRAIL_R20',
  'E3_PARTIAL_BE_48H', 'E3_PARTIAL_R15', 'E3_PARTIAL_R25',
];

const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025', 'chunks_1m', 'gz'],
  ['token_scanner_2026_h1', 'metrics_h1', 'chunks_1m', 'gz'],
  ['token_scanner_90d_oos', 'metrics90d', 'chunks_1m', 'json'],
  ['token_scanner_90d', 'metrics90d', 'chunks_v2', 'json'],
];

const readJson = async (fp) => { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } };
const readGzJson = async (fp) => { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } };
const dedupeSort15m = (arr) => {
  const mp = new Map();
  for (const r of arr) {
    const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (ts > 0 && o > 0 && c > 0) mp.set(ts, [ts, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};
const smaSlice = (arr, en, p) => { if (en + 1 < p) return null; let s = 0; for (let i = en - p + 1; i <= en; i++) s += arr[i]; return s / p; };
const stdSlice = (arr, en, p, m) => { if (en + 1 < p || m == null) return null; let s = 0; for (let i = en - p + 1; i <= en; i++) { const d = arr[i] - m; s += d * d; } return Math.sqrt(s / p); };
const pctRankWin = (arr, en, win, minN) => {
  const v = arr[en]; if (!Number.isFinite(v)) return null;
  let cnt = 0, le = 0;
  for (let i = Math.max(0, en - win + 1); i <= en; i++) { const x = arr[i]; if (Number.isFinite(x)) { cnt++; if (x <= v) le++; } }
  return cnt >= minN ? le / cnt : null;
};
const ymOf = (ts) => new Date(ts).toISOString().slice(0, 7);
const qvTierOf = (qv) => (qv < 20e6 ? 'LOW' : qv < 50e6 ? 'MID' : qv < 150e6 ? 'HIGH' : 'MEGA');

function checkMemGuard(label) {
  const mu = process.memoryUsage();
  const heapMB = Math.round(mu.heapUsed / 1048576);
  const rssMB = Math.round(mu.rss / 1048576);
  if (heapMB > MAX_HEAP_MB || rssMB > MAX_RSS_MB) {
    throw new Error(`MEMORY_GUARD_STOP at ${label}: heap=${heapMB}MB rss=${rssMB}MB`);
  }
  return { heapMB, rssMB };
}

async function writeStatus(obj) {
  await fs.writeFile(STATUS_FP, JSON.stringify({ updatedAtUtc: new Date().toISOString(), ...obj }, null, 2));
}

async function readGzLines(fp, onRow) {
  await new Promise((res, rej) => {
    const rs = createReadStream(fp);
    const gz = zlib.createGunzip();
    const rl = readline.createInterface({ input: gz, crlfDelay: Infinity });
    gz.on('error', rej); rs.on('error', rej);
    rl.on('line', (ln) => { if (ln) onRow(JSON.parse(ln)); });
    rl.on('close', res);
    rs.pipe(gz);
  });
}

function packMarks(marks) {
  if (!Array.isArray(marks) || !marks.length) return null;
  const out = new Array(marks.length * 3);
  for (let i = 0; i < marks.length; i++) {
    out[i * 3] = marks[i].ts;
    out[i * 3 + 1] = Number(marks[i].low.toPrecision(7));
    out[i * 3 + 2] = Number(marks[i].close.toPrecision(7));
  }
  return out;
}
function unpackMarks(arr) {
  if (!Array.isArray(arr) || !arr.length) return null;
  const out = new Array(arr.length / 3);
  for (let i = 0; i < out.length; i++) out[i] = { ts: arr[i * 3], low: arr[i * 3 + 1], close: arr[i * 3 + 2] };
  return out;
}

await fs.mkdir(CKPT_DIR, { recursive: true });
const t0 = Date.now();
await writeStatus({ stage: 'INIT', coinsDone: 0 });

// --- STAGE 0: Load BTC, symbol roster, 1m chunk index ---
const symSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) {
  for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
    if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) symSet.add(s); }
  }
}
const allSyms = [...symSet].sort();
const chunkIndex = new Map();
for (const [v, , chDir, kind] of VAULTS) {
  let subs = []; try { subs = (await fs.readdir(path.join(CACHE, v, chDir))).sort(); } catch { continue; }
  for (const sub of subs) {
    let files = []; try { files = await fs.readdir(path.join(CACHE, v, chDir, sub)); } catch { continue; }
    for (const f of files) {
      const sym = f.replace(/\.json(\.gz)?$/, '');
      if (!symSet.has(sym)) continue;
      if (!chunkIndex.has(sym)) chunkIndex.set(sym, []);
      chunkIndex.get(sym).push({ fp: path.join(CACHE, v, chDir, sub, f), isGz: kind === 'gz' || f.endsWith('.gz') });
    }
  }
}
const btcRaw = [];
for (const [v] of VAULTS) {
  const k = await readJson(path.join(CACHE, v, 'klines15m/BTCUSDT.json'));
  if (Array.isArray(k)) btcRaw.push(...k);
}
const btc15 = dedupeSort15m(btcRaw);
const btcPx = new Map(btc15.map((r) => [r[0], r[4]]));
const validSyms = allSyms.filter((s) => s !== 'BTCUSDT');

// --- STAGE 1: Stream compact per-arm checkpoints coin-by-coin (bounded RAM!) ---
const armStreams = {};
const armFiles = {};
const armCounts = Object.fromEntries(ARMS.map((a) => [a, 0]));
for (const arm of ARMS) {
  const gz = zlib.createGzip({ level: 1 }); // fast compression, tiny CPU
  const fp = path.join(CKPT_DIR, `${arm}.jsonl.gz`);
  const ws = createWriteStream(fp);
  gz.pipe(ws);
  armStreams[arm] = gz;
  armFiles[arm] = { fp, ws };
}

const randPool = [];
const rng = makeRng(20261230);
let coinsLoaded = 0;

try {
  for (let ci = 0; ci < validSyms.length; ci++) {
    const sym = validSyms[ci];
    const kArr = [], oi = {};
    for (const [v, ms] of VAULTS) {
      const [k, m] = await Promise.all([
        readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)),
        readJson(path.join(CACHE, v, ms, `${sym}.json`)),
      ]);
      if (Array.isArray(k)) kArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h);
    }
    if (kArr.length < 500) continue;
    coinsLoaded++;
    const kl = dedupeSort15m(kArr);
    const N = kl.length;
    const fl = parseFundingList((await readJson(path.join(FDIR, `${sym}.json`))) || []);
    const fp = buildFundingPrefix(fl);

    const idx15 = new Map(), px15 = new Map();
    const closes = new Float64Array(N), highs = new Float64Array(N), lows = new Float64Array(N);
    const qvPref = new Float64Array(N + 1), vPref = new Float64Array(N + 1), pvPref = new Float64Array(N + 1);
    const hi4 = new Float64Array(N), lo4 = new Float64Array(N), v4 = new Float64Array(N), tr15 = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      idx15.set(kl[i][0], i); px15.set(kl[i][0], kl[i][4]);
      highs[i] = kl[i][2]; lows[i] = kl[i][3]; closes[i] = kl[i][4];
      qvPref[i + 1] = qvPref[i] + kl[i][6];
      vPref[i + 1] = vPref[i] + kl[i][5];
      pvPref[i + 1] = pvPref[i] + ((kl[i][2] + kl[i][3] + kl[i][4]) / 3) * kl[i][5];
      tr15[i] = i === 0 ? kl[i][2] - kl[i][3] : Math.max(kl[i][2] - kl[i][3], Math.abs(kl[i][2] - kl[i - 1][4]), Math.abs(kl[i][3] - kl[i - 1][4]));
      if (i >= 3) {
        let hh = highs[i - 3], ll = lows[i - 3], vv = 0;
        for (let j = i - 3; j <= i; j++) { if (highs[j] > hh) hh = highs[j]; if (lows[j] < ll) ll = lows[j]; vv += kl[j][5]; }
        hi4[i] = hh; lo4[i] = ll; v4[i] = vv;
      }
    }
    const bbWidth = new Float64Array(N); bbWidth.fill(NaN);
    const atr14 = new Float64Array(N); atr14.fill(NaN);
    let trSum14 = 0;
    for (let i = 0; i < N; i++) {
      trSum14 += tr15[i]; if (i >= 14) trSum14 -= tr15[i - 14];
      if (i >= 13) atr14[i] = trSum14 / 14;
      if (i >= 19) { const m = smaSlice(closes, i, 20), sd = stdSlice(closes, i, 20, m); if (m > 0 && sd != null) bbWidth[i] = (4 * sd) / m; }
    }

    // Flat typed arrays for 1m OHLC + taker flow (freed after each coin!)
    const m1Base = kl[0][0] < D0 ? Math.floor(kl[0][0] / M1) * M1 : D0;
    const m1Tot = Math.max(1, Math.floor((kl[N - 1][0] + 49 * HOUR - m1Base) / M1));
    const m1O = new Float64Array(m1Tot), m1H = new Float64Array(m1Tot), m1L = new Float64Array(m1Tot), m1C = new Float64Array(m1Tot);
    const tbArr = new Float64Array(N), v1mArr = new Float64Array(N), has1mT = new Uint8Array(N);
    for (const { fp: cfp, isGz } of (chunkIndex.get(sym) || [])) {
      const arr = isGz ? await readGzJson(cfp) : await readJson(cfp);
      if (!Array.isArray(arr)) continue;
      for (let j = 0; j < arr.length; j++) {
        const r = arr[j], mts = +r[0], cls = +r[4];
        if (!(mts > 0 && cls > 0)) continue;
        const mi = Math.floor((mts - m1Base) / M1);
        if (mi < 0 || mi >= m1Tot || m1O[mi] > 0) continue;
        m1O[mi] = +r[1]; m1H[mi] = +r[2]; m1L[mi] = +r[3]; m1C[mi] = cls;
        const bi = idx15.get(Math.floor(mts / M15) * M15);
        if (bi !== undefined) { v1mArr[bi] += (+r[5] || 0); tbArr[bi] += (+r[6] || 0); has1mT[bi] = 1; }
      }
    }
    const m1Map = {
      get(ts) {
        const mi = Math.floor((ts - m1Base) / M1);
        if (mi < 0 || mi >= m1Tot || !(m1O[mi] > 0)) return undefined;
        return [m1O[mi], m1H[mi], m1L[mi], m1C[mi]];
      },
    };
    const v1Pref = new Float64Array(N + 1), tbPref = new Float64Array(N + 1), hcPref = new Uint32Array(N + 1);
    for (let i = 0; i < N; i++) { v1Pref[i + 1] = v1Pref[i] + v1mArr[i]; tbPref[i + 1] = tbPref[i] + tbArr[i]; hcPref[i + 1] = hcPref[i] + has1mT[i]; }
    const imbRange = (st, en, minB) => {
      if (st < 0 || en < st || (hcPref[en + 1] - hcPref[st]) < minB) return null;
      const tv = v1Pref[en + 1] - v1Pref[st]; return tv > 0 ? ((2 * (tbPref[en + 1] - tbPref[st]) - tv) / tv) * 100 : null;
    };
    const eq1hAtr14 = (k) => {
      if (k < 239) return null;
      let sum = 0;
      for (let h = 0; h < 14; h++) {
        const bi = k - h * 4, pc = closes[bi - 4];
        sum += Math.max(hi4[bi] - lo4[bi], Math.abs(hi4[bi] - pc), Math.abs(lo4[bi] - pc));
      }
      return sum / 14;
    };

    const watchFlag = new Uint8Array(N);
    const imb15Arr = new Float64Array(N); imb15Arr.fill(NaN);
    const imb1hArr = new Float64Array(N); imb1hArr.fill(NaN);
    const fundArr = new Float64Array(N); fundArr.fill(NaN);
    const lastArmTs = Object.fromEntries(ARMS.map((a) => [a, -Infinity]));

    for (let k = 48; k < N - 2; k++) {
      const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
      const execTs = ts + M15;
      const p24 = px15.get(ts - DAY); if (!(p24 > 0)) continue;
      const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k - 95)];
      if (qv24 < MIN_QV24) continue;

      const c = closes[k], h = highs[k], l = lows[k];
      const chg24 = ((c - p24) / p24) * 100;
      const clv = h > l ? (c - l) / (h - l) : 0.5;
      const fInfo = lastFundingCausal(fl, execTs);
      const fund8hEq = fInfo ? fInfo.rate8hEq : null;
      if (fund8hEq != null) fundArr[k] = fund8hEq;

      const mTs = Math.floor(ts / HOUR) * HOUR - HOUR;
      const oiNow = oi[mTs] > 0 ? +oi[mTs] : null;
      const oi4hAgo = oi[mTs - 4 * HOUR] > 0 ? +oi[mTs - 4 * HOUR] : null;
      const oiChg4h = oiNow != null && oi4hAgo != null ? ((oiNow - oi4hAgo) / oi4hAgo) * 100 : null;

      const rImb15m = imbRange(k, k, 1);
      const rImb1h = imbRange(k - 3, k, 4);
      const rImb3h = imbRange(k - 11, k, 9);
      if (rImb15m != null) imb15Arr[k] = rImb15m;
      if (rImb1h != null) imb1hArr[k] = rImb1h;

      const bNow = btcPx.get(ts), b4h = btcPx.get(ts - 4 * HOUR), b24h = btcPx.get(ts - DAY);
      const btcRet4h = bNow > 0 && b4h > 0 ? ((bNow - b4h) / b4h) * 100 : null;
      const rs24h = bNow > 0 && b24h > 0 ? chg24 - ((bNow - b24h) / b24h) * 100 : null;
      const p4h = px15.get(ts - 4 * HOUR);
      const ret4h = p4h > 0 ? ((c - p4h) / p4h) * 100 : null;
      const rs4h = ret4h != null && btcRet4h != null ? ret4h - btcRet4h : null;
      const atrPct15 = Number.isFinite(atr14[k]) ? (atr14[k] / c) * 100 : null;
      const isHighVol = Math.abs(chg24) >= 5 || (atrPct15 != null && atrPct15 >= 1.5);
      const bbPct7d = Number.isFinite(bbWidth[k]) ? pctRankWin(bbWidth, k, 672, 192) : null;

      let scA4 = null;
      if (k >= 239) {
        const hBase = k - 236;
        let mnL = Infinity, mnIdx = 12, mxH = -Infinity, mxIdx = 12;
        for (let hi = 12; hi < 60; hi++) { const bi = hBase + hi * 4; if (lo4[bi] < mnL) { mnL = lo4[bi]; mnIdx = hi; } if (hi4[bi] > mxH) { mxH = hi4[bi]; mxIdx = hi; } }
        let aIdx = c >= (mnL + mxH) / 2 ? mnIdx : mxIdx; if (60 - aIdx < 6) aIdx = 48;
        let cpv = 0, cv = 0; for (let hi = aIdx; hi < 60; hi++) { const bi = hBase + hi * 4, vv = Math.max(v4[bi], 1e-9); cpv += ((hi4[bi] + lo4[bi] + closes[bi]) / 3) * vv; cv += vv; }
        const vw1h = cv > 0 ? cpv / cv : c;
        let s5 = 0, s14 = 0, s20 = 0;
        for (let hi = 40; hi < 60; hi++) { const cl = closes[hBase + hi * 4]; s20 += cl; if (hi >= 46) s14 += cl; if (hi >= 55) s5 += cl; }
        s5 /= 5; s14 /= 14; s20 /= 20;
        let vr = 0; for (let hi = 40; hi < 60; hi++) { const d = closes[hBase + hi * 4] - s20; vr += d * d; }
        const sqz1h = s20 > 0 && (4 * Math.sqrt(vr / 20)) / s20 < 0.045;
        let ph1 = -Infinity, pl1 = Infinity; for (let hi = 36; hi < 57; hi++) { const bi = hBase + hi * 4; if (hi4[bi] > ph1) ph1 = hi4[bi]; if (lo4[bi] < pl1) pl1 = lo4[bi]; }
        const bos1h = c > ph1 && closes[k - 4] >= ph1 * 0.99;
        const sfpLo1h = (lo4[k - 8] < pl1 && closes[k - 8] > pl1) || (lo4[k - 4] < pl1 && closes[k - 4] > pl1) || (lo4[k] < pl1 && c > pl1);
        const sDeriv = weightedAvailable([[0.6, oiChg4h != null ? ramp(oiChg4h, -1, 6) : null], [0.4, fund8hEq != null ? 1 - ramp(fund8hEq, -0.0015, 0.0004) : null]]);
        const sFlow = rImb3h != null ? ramp(rImb3h, -5, 25) : null;
        const sStruct = weightedAvailable([[0.4, c >= vw1h ? (s5 > s14 * 1.015 ? 1 : 0.65) : 0.2], [0.35, bos1h ? 1 : (sqz1h ? 0.75 : (sfpLo1h ? 0.85 : 0.25))], [0.25, ramp(clv, 0.2, 0.85)]]);
        const wA4 = weightedAvailable([[0.30, sDeriv.score != null ? sDeriv.score / 100 : null], [0.30, sFlow], [0.30, sStruct.score != null ? sStruct.score / 100 : null], [0.10, rs24h != null ? ramp(rs24h, -1, 6) : null]]);
        if (wA4.cov >= 0.60) scA4 = wA4.score;
      }
      if (scA4 != null && scA4 >= 60 && fund8hEq != null && fund8hEq <= 0.00025) watchFlag[k] = 1;

      const a4Base = scA4 != null && scA4 >= 70 && fund8hEq != null && fund8hEq <= 0.00025 && rImb3h != null && rImb3h >= 5;
      const sma20 = k >= 19 ? smaSlice(closes, k, 20) : null;
      const baseMom = ret4h != null && ret4h >= 3.0 && sma20 != null && c > sma20 && rs4h != null && rs4h > 0 && chg24 <= 30;

      // Test 1: require exact contiguous W*15m timestamp span so gaps never fake confirmation!
      const checkT1 = (W, minPos, applyCap = true) => {
        const wIdx = k - W;
        if (wIdx < 48 || !watchFlag[wIdx] || (ts - kl[wIdx][0]) !== W * M15) return false;
        const wImb = [], wLow = [];
        for (let j = wIdx + 1; j <= k; j++) {
          wImb.push(Number.isFinite(imb15Arr[j]) ? imb15Arr[j] : null);
          wLow.push(lows[j]);
        }
        return evalDemandPersistConfirm(
          { close: closes[wIdx], low: lows[wIdx] },
          { close: c, rImb1h: Number.isFinite(imb1hArr[k]) ? imb1hArr[k] : null, fund8hEq: Number.isFinite(fundArr[k]) ? fundArr[k] : null },
          wImb, wLow, { minPosImbBars: minPos, applyImbCap: applyCap }
        ).ok;
      };

      let low12h = Infinity, high7d = -Infinity;
      for (let i = Math.max(0, k - 47); i <= k; i++) if (lows[i] < low12h) low12h = lows[i];
      for (let i = Math.max(0, k - 671); i <= k; i++) if (highs[i] > high7d) high7d = highs[i];
      const atr1h = eq1hAtr14(k);
      const atr1hPct = atr1h != null ? (atr1h / c) * 100 : null;
      const slDist = computeCausalStructSlDist(c, low12h, atr1h);
      const trailDist = atr1h != null ? clamp((2.0 * atr1h) / c, 0.04, 0.12) : 0.08;
      let z48h = null;
      if (k >= 191) { const m48 = smaSlice(closes, k, 192), sd48 = stdSlice(closes, k, 192, m48); if (sd48 > 0) z48h = (c - m48) / sd48; }
      const st24 = Math.max(0, k - 95);
      const v24 = vPref[k + 1] - vPref[st24];
      const vwap24 = v24 > 0 ? (pvPref[k + 1] - pvPref[st24]) / v24 : c;
      const distVwap24Atr = Number.isFinite(atr14[k]) && atr14[k] > 0 ? (c - vwap24) / atr14[k] : null;
      const fRR = { close: c, z48h, distVwap24Atr, chg24, atr1hPct, slDist, high7d, bbPct7d };

      const hits = {
        A4_BASE_E0: a4Base,
        BASE_SIMPLE_MOM_E0: baseMom,
        T1_PERSIST_W4: checkT1(4, 3, true),
        T1_HOLD_NO_CAP: checkT1(4, 3, false),
        T1_PERSIST_W2: checkT1(2, 2, true),
        T1_PERSIST_W8: checkT1(8, 5, true),
        T2_STRETCH_RR: a4Base && evalOverstretchAndRR(fRR, { maxZ48h: 2.0, rrMin: 1.5 }).ok,
        T2_BLIND_SCORE74: a4Base && scA4 >= 74,
        T2_Z15_RR15: a4Base && evalOverstretchAndRR(fRR, { maxZ48h: 1.5, rrMin: 1.5 }).ok,
        T2_Z25_RR15: a4Base && evalOverstretchAndRR(fRR, { maxZ48h: 2.5, rrMin: 1.5 }).ok,
        T2_Z20_RR12: a4Base && evalOverstretchAndRR(fRR, { maxZ48h: 2.0, rrMin: 1.2 }).ok,
        T2_Z20_RR20: a4Base && evalOverstretchAndRR(fRR, { maxZ48h: 2.0, rrMin: 2.0 }).ok,
        E1_TIME_24H_SL10: a4Base,
        E2_STRUCT_ATR_TRAIL: a4Base,
        E2_TRAIL_R10: a4Base,
        E2_TRAIL_R20: a4Base,
        E3_PARTIAL_BE_48H: a4Base,
        E3_PARTIAL_R15: a4Base,
        E3_PARTIAL_R25: a4Base,
      };

      const btcSign = btcRet4h == null ? 'U' : btcRet4h >= 0 ? 'P' : 'N';
      const stratum = `${ymOf(execTs)}|${isHighVol ? 1 : 0}|${qvTierOf(qv24)}|${btcSign}`;
      if (ts % HOUR === 0 && rng() < 0.005) {
        const trR = sim1mExitVariant(execTs, m1Map, fp, { mode: 'E0_BASE_48H_SL15', rtFeePct: 0.40, slOvershootFrac: 0.02 });
        if (!trR.censored) randPool.push({ key: stratum, net: trR.netPnlPct, dirNet: trR.dirNetPnlPct, fund: trR.fundPnlPct });
      }

      const sp48 = splitOf18m(execTs, 48 * HOUR);
      const cacheE = new Map();
      const runExit = (arm, stress2x = false) => {
        const isExitVar = arm.startsWith('E1_') || arm.startsWith('E2_') || arm.startsWith('E3_');
        const modeKey = isExitVar ? arm : 'E0';
        const ck = `${modeKey}|${stress2x ? 2 : 1}`;
        if (cacheE.has(ck)) return cacheE.get(ck);
        const fee = stress2x ? 0.80 : 0.40, ov = stress2x ? 0.04 : 0.02;
        let opts = { mode: 'E0_BASE_48H_SL15', rtFeePct: fee, slOvershootFrac: ov, collectMarks15m: !stress2x };
        if (arm === 'E1_TIME_24H_SL10') opts = { ...opts, mode: 'E1_TIME_24H_SL10' };
        else if (arm === 'E2_STRUCT_ATR_TRAIL') opts = { ...opts, mode: 'E2_STRUCT_ATR_TRAIL', slDist, trailActR: 1.5, trailDist };
        else if (arm === 'E2_TRAIL_R10') opts = { ...opts, mode: 'E2_STRUCT_ATR_TRAIL', slDist, trailActR: 1.0, trailDist };
        else if (arm === 'E2_TRAIL_R20') opts = { ...opts, mode: 'E2_STRUCT_ATR_TRAIL', slDist, trailActR: 2.0, trailDist };
        else if (arm === 'E3_PARTIAL_BE_48H') opts = { ...opts, mode: 'E3_PARTIAL_BE_48H', slDist, partialR: 2.0 };
        else if (arm === 'E3_PARTIAL_R15') opts = { ...opts, mode: 'E3_PARTIAL_BE_48H', slDist, partialR: 1.5 };
        else if (arm === 'E3_PARTIAL_R25') opts = { ...opts, mode: 'E3_PARTIAL_BE_48H', slDist, partialR: 2.5 };
        const res = sim1mExitVariant(execTs, m1Map, fp, opts);
        cacheE.set(ck, res);
        return res;
      };

      for (const arm of ARMS) {
        if (!hits[arm] || ts - lastArmTs[arm] < DEDUP_MS) continue;
        lastArmTs[arm] = ts;
        const tr = runExit(arm, false);
        const tr2x = runExit(arm, true);
        armCounts[arm]++;
        const row = tr.censored
          ? { sym, execTs, split: sp48, qv24: Math.round(qv24), score: scA4 != null ? r2(scA4) : null, stratum, censored: true, censorReason: tr.censorReason }
          : {
              sym, execTs, split: sp48, qv24: Math.round(qv24), score: scA4 != null ? r2(scA4) : null, stratum, censored: false,
              exitTs: tr.exitTs, ePx: tr.ePx, slDistUsed: tr.slDistUsed, exitReason: tr.exitReason,
              partialFilled: tr.partialFilled, partialExitTs: tr.partialExitTs, partialExitPx: tr.partialExitPx, partialFrac: tr.partialFrac,
              pricePnlPct: tr.pricePnlPct, fundPnlPct: tr.fundPnlPct, feePnlPct: tr.feePnlPct, dirNetPnlPct: tr.dirNetPnlPct, netPnlPct: tr.netPnlPct,
              mfePct: tr.mfePct, maePct: tr.maePct, holdMinActual: tr.holdMinActual,
              marks: packMarks(tr.marks15m),
              t2x: tr2x.censored ? null : { exitTs: tr2x.exitTs, ePx: tr2x.ePx, slDistUsed: tr2x.slDistUsed, pricePnlPct: tr2x.pricePnlPct, fundPnlPct: tr2x.fundPnlPct, feePnlPct: tr2x.feePnlPct, dirNetPnlPct: tr2x.dirNetPnlPct, netPnlPct: tr2x.netPnlPct },
            };
        armStreams[arm].write(`${JSON.stringify(row)}\n`);
      }
    }

    if ((ci + 1) % 20 === 0 || ci === validSyms.length - 1) {
      const mem = checkMemGuard(`stage1 coin ${ci + 1}/${validSyms.length}`);
      await writeStatus({ stage: 'STAGE1_REPLAY', coinsDone: ci + 1, coinsTotal: validSyms.length, elapsedSec: r2((Date.now() - t0) / 1000), ...mem, armCounts });
      console.log(`[S1 ${ci + 1}/${validSyms.length}] ${sym} (${((Date.now() - t0) / 1000).toFixed(1)}s) heap=${mem.heapMB}MB rss=${mem.rssMB}MB | A4=${armCounts.A4_BASE_E0} T1_W4=${armCounts.T1_PERSIST_W4} T2_RR=${armCounts.T2_STRETCH_RR}`);
    }
  }
} finally {
  await Promise.all(ARMS.map((arm) => new Promise((r) => { armFiles[arm].ws.on('finish', r); armStreams[arm].end(); })));
}

console.log(`Stage 1 complete in ${((Date.now() - t0) / 1000).toFixed(1)}s (${coinsLoaded} coins). randPool=${randPool.length}`);

// --- STAGE 2: Load ONE arm at a time (tiny heap!) and compute ALL metrics ---
const opp12BySym = new Map();
let nOpp12All = 0;
await readGzLines(path.join(R1_OUT, '18m_opp_episodes.jsonl.gz'), (e) => {
  if (e.kind === 'OPP12') {
    nOpp12All++;
    (opp12BySym.get(e.sym) || (() => { const a = []; opp12BySym.set(e.sym, a); return a; })()).push(e);
  }
});

const poolByKey = new Map();
for (const r of randPool) (poolByKey.get(r.key) || (() => { const a = []; poolByKey.set(r.key, a); return a; })()).push(r);

function matchedNull(filled, B = 500, seed = 99) {
  if (!filled.length || !randPool.length) return null;
  const counts = new Map();
  for (const e of filled) counts.set(e.stratum, (counts.get(e.stratum) || 0) + 1);
  const rn = makeRng(seed);
  const nets = [], dirs = [];
  for (let b = 0; b < B; b++) {
    let sn = 0, sd = 0, cnt = 0;
    for (const [k, c] of counts.entries()) {
      const p = poolByKey.get(k) || randPool;
      for (let i = 0; i < c; i++) { const x = p[Math.floor(rn() * p.length)]; sn += x.net; sd += x.dirNet; cnt++; }
    }
    if (cnt) { nets.push(sn / cnt); dirs.push(sd / cnt); }
  }
  const obsNet = mean(filled.map((e) => e.netPnlPct));
  const obsDir = mean(filled.map((e) => e.dirNetPnlPct));
  return {
    nullNet: r3(mean(nets)),
    nullDirNet: r3(mean(dirs)),
    pNetGtNullPct: r2((nets.filter((x) => obsNet > x).length / B) * 100),
    pDirGtNullPct: r2((dirs.filter((x) => obsDir > x).length / B) * 100),
  };
}

function episodeMatch12(evs) {
  const byS = new Map();
  for (const e of evs) (byS.get(e.sym) || (() => { const a = []; byS.set(e.sym, a); return a; })()).push(e);
  let mStrict = 0, mEarly = 0;
  const lStrict = [], lEarly = [];
  for (const [sym, eps] of opp12BySym.entries()) {
    const arr = byS.get(sym); if (!arr) continue;
    for (const ep of eps) {
      let bE = null, bS = null;
      for (const e of arr) {
        const dt = e.execTs - ep.t0ExecTs;
        if (dt >= -4 * HOUR && dt <= 12 * HOUR) {
          if (bE == null || dt < bE) bE = dt;
          if (dt >= 0 && (bS == null || dt < bS)) bS = dt;
        }
      }
      if (bS != null) { mStrict++; lStrict.push(bS / 60_000); }
      if (bE != null) { mEarly++; lEarly.push(bE / 60_000); }
    }
  }
  return {
    recallStrictPct: nOpp12All ? r2((mStrict / nOpp12All) * 100) : null,
    recallEarlyPct: nOpp12All ? r2((mEarly / nOpp12All) * 100) : null,
    lagStrictMedMin: lStrict.length ? r2(med(lStrict)) : null,
    lagEarlyMedMin: lEarly.length ? r2(med(lEarly)) : null,
  };
}

const strip = (p) => { const { dailyRets, top10Syms, ...rest } = p; return rest; };
const summaries = {};
const nTrials = ARMS.length * 2;
let a4TrainSignals = 0;
let matchedFreqTest1 = null;

for (let ai = 0; ai < ARMS.length; ai++) {
  const arm = ARMS[ai];
  const evs = [];
  const t2xList = [];
  await readGzLines(armFiles[arm].fp, (o) => {
    if (!o.censored) {
      o.marks15m = unpackMarks(o.marks);
      delete o.marks;
      if (o.t2x) { t2xList.push({ ...o.t2x, sym: o.sym, execTs: o.execTs, qv24: o.qv24 }); delete o.t2x; }
    }
    evs.push(o);
  });
  const filled = evs.filter((e) => !e.censored);
  if (arm === 'A4_BASE_E0') a4TrainSignals = evs.filter((e) => e.split === 'TRAIN').length;
  if (arm === 'T1_PERSIST_W4' && a4TrainSignals > 0) {
    const t1Tr = evs.filter((e) => e.split === 'TRAIN' && e.score != null).sort((a, b) => (b.score - a.score) || (a.execTs - b.execTs));
    const cut = t1Tr.length >= a4TrainSignals ? t1Tr[a4TrainSignals - 1].score : null;
    const sub = cut != null ? filled.filter((e) => e.score != null && e.score >= cut) : [];
    const pM = simulatePortfolioR2(sub, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'MTM_ADVERSE_LOW', killPct: 15, day0Ms: D0, nDays: N_DAYS });
    const pU = simulatePortfolioR2(sub, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'NONE', day0Ms: D0, nDays: N_DAYS });
    matchedFreqTest1 = {
      a4TrainSignals,
      t1TrainFrozenCut: cut,
      t1AllAtCut: sub.length ? { n: sub.length, avgNet: r3(mean(sub.map((e) => e.netPnlPct))), avgDirNet: r3(mean(sub.map((e) => e.dirNetPnlPct))) } : null,
      primaryMtmLowKill15: { killed: pM.killed, killedReason: pM.killedReason, n: pM.n, finalEq: pM.finalEq, dirNetEq: pM.dirNetEq, maxMtmDdPct: pM.maxMtmDdPct },
      uncappedDiag: { n: pU.n, finalEq: pU.finalEq, dirNetEq: pU.dirNetEq, maxMtmDdPct: pU.maxMtmDdPct },
      bySplit: Object.fromEntries(['TRAIN', 'DEV', 'HOLDOUT_INT'].map((sp) => {
        const sf = sub.filter((e) => e.split === sp);
        return [sp, { n: sf.length, net: sf.length ? r3(mean(sf.map((e) => e.netPnlPct))) : null, dirNet: sf.length ? r3(mean(sf.map((e) => e.dirNetPnlPct))) : null }];
      })),
    };
  }

  const pMtmLow = simulatePortfolioR2(filled, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'MTM_ADVERSE_LOW', killPct: 15, day0Ms: D0, nDays: N_DAYS });
  const pMtmClose = simulatePortfolioR2(filled, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'MTM_CLOSE', killPct: 15, day0Ms: D0, nDays: N_DAYS });
  const pUncap = simulatePortfolioR2(filled, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'NONE', day0Ms: D0, nDays: N_DAYS });
  const pEx10 = simulatePortfolioR2(filled, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'NONE', excludeSyms: new Set(pUncap.top10Syms) });
  const p2x = simulatePortfolioR2(t2xList, { sizingMode: 'EQUAL_FIXED_RISK', riskUsd: 10, maxNotionalPerSlotUsd: 250, maxGrossUsd: 1000, killMode: 'NONE' });
  const pFix100 = simulatePortfolioR2(filled, { sizingMode: 'FIXED_NOTIONAL', fixedNotionalUsd: 100, killMode: 'NONE' });

  const splits = {};
  for (const sp of ['TRAIN', 'DEV', 'HOLDOUT_INT']) {
    const sf = filled.filter((e) => e.split === sp);
    splits[sp] = { n: sf.length, net: sf.length ? r3(mean(sf.map((e) => e.netPnlPct))) : null, dirNet: sf.length ? r3(mean(sf.map((e) => e.dirNetPnlPct))) : null, fund: sf.length ? r3(mean(sf.map((e) => e.fundPnlPct))) : null };
  }
  const byMonth = {};
  for (const e of filled) (byMonth[ymOf(e.execTs)] ||= []).push(e);
  const monthly = Object.fromEntries(Object.entries(byMonth).sort().map(([ym, a]) => [ym, { n: a.length, net: r3(mean(a.map((x) => x.netPnlPct))), dirNet: r3(mean(a.map((x) => x.dirNetPnlPct))) }]));
  const exitReasons = {};
  for (const e of filled) exitReasons[e.exitReason] = (exitReasons[e.exitReason] || 0) + 1;
  const exTop5DirPct = filled.length >= 20 ? r3(mean([...filled.map((e) => e.dirNetPnlPct)].sort((a, b) => a - b).slice(0, Math.floor(filled.length * 0.95)))) : null;

  summaries[arm] = {
    signals: evs.length,
    filled: filled.length,
    censored: evs.length - filled.length,
    exitReasons,
    avgNet: filled.length ? r3(mean(filled.map((e) => e.netPnlPct))) : null,
    avgDirNet: filled.length ? r3(mean(filled.map((e) => e.dirNetPnlPct))) : null,
    avgFund: filled.length ? r3(mean(filled.map((e) => e.fundPnlPct))) : null,
    exTop5DirPct,
    clNet: clusteredTStat(filled, (e) => e.netPnlPct),
    clDirNet: clusteredTStat(filled, (e) => e.dirNetPnlPct),
    epMatch12: episodeMatch12(evs),
    matchedNull: matchedNull(filled, 500, 99 + ai),
    primaryMtmLowKill15: strip(pMtmLow),
    mtmCloseKill15: { killed: pMtmClose.killed, killedReason: pMtmClose.killedReason, n: pMtmClose.n, finalEq: pMtmClose.finalEq, dirNetEq: pMtmClose.dirNetEq, maxMtmDdPct: pMtmClose.maxMtmDdPct },
    uncappedDiagFixedRisk: { ...strip(pUncap), dsrPct: dsrPct(pUncap.dailyRets, nTrials) },
    uncappedExTop10: { n: pEx10.n, finalEq: pEx10.finalEq, dirNetEq: pEx10.dirNetEq, maxMtmDdPct: pEx10.maxMtmDdPct },
    uncapped2xStress: { n: p2x.n, finalEq: p2x.finalEq, dirNetEq: p2x.dirNetEq, maxRealDdPct: p2x.maxRealDdPct },
    fixedNotional100Diag: { n: pFix100.n, finalEq: pFix100.finalEq, dirNetEq: pFix100.dirNetEq, maxRealDdPct: pFix100.maxRealDdPct },
    splits,
    monthly,
  };
  const mem = checkMemGuard(`stage2 arm ${arm}`);
  await writeStatus({ stage: 'STAGE2_ANALYZE', armDone: ai + 1, armTotal: ARMS.length, lastArm: arm, ...mem });
  console.log(`[S2 ${ai + 1}/${ARMS.length}] ${arm.padEnd(20)} sig=${String(evs.length).padStart(5)} fill=${String(filled.length).padStart(5)} net=${summaries[arm].avgNet}% dir=${summaries[arm].avgDirNet}% | MTM15=$${pMtmLow.finalEq}(${pMtmLow.killed ? 'K:' + pMtmLow.n : 'OK'}) | uncap=$${pUncap.finalEq}(dir$${pUncap.dirNetEq}) ex10=$${pEx10.finalEq} 2x=$${p2x.finalEq} heap=${mem.heapMB}MB`);
}

await fs.writeFile(path.join(OUT, '02_r2_18m_replay_summary.json'), JSON.stringify({
  generatedAtUtc: new Date().toISOString(),
  elapsedSec: r2((Date.now() - t0) / 1000),
  coinsLoaded,
  randPoolSize: randPool.length,
  nTrials,
  venueNote: 'BINANCE_ARCHIVE_SINGLE_VENUE',
  matchedFreqTest1,
  summaries,
}, null, 2));

await fs.rm(CKPT_DIR, { recursive: true, force: true });
await writeStatus({ stage: 'DONE', elapsedSec: r2((Date.now() - t0) / 1000), coinsLoaded, summaryFile: '02_r2_18m_replay_summary.json' });
console.log(`DONE 02_run_r2_18m_replay in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
