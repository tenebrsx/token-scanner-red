/**
 * 02_run_18m_long_lab.mjs — Primary 18M Experiment & Causal Opportunity Discovery
 *
 * Strictly causal, sequential, low-RAM (<450 MB), read-only against ~/token_scanner_cache.
 * Fixes C-LAB-01 (early stop censoring bug) and C-LAB-02 (1h OI alignment on :15/:30/:45 bars).
 * Evaluates ALL preregistered baselines & bounded mechanism families (A, B, C, D) on
 * identical 15m closed-bar grids, honest k=48 start, exact 1m next-open fills, verified funding,
 * conservative SL-first + 2% overshoot + 0.40% RT (and 2x stress + 24h/SL10 secondary).
 *
 * Prior-mining notice: 18M archive was mined in prior repo phases -> DIAGNOSTIC, not fresh holdout.
 */
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { evaluateStrongLong5LTrend } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/strategies/strongLong.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';
import {
  M1, M15, HOUR, DAY,
  SPLIT_TRAIN_END, SPLIT_DEV_START, SPLIT_DEV_END, SPLIT_HOLD_START,
  splitOf18m, clamp, ramp, mean, std, med, pct, r2, r3, r4,
  parseFundingList, buildFundingPrefix, lastFundingCausal,
  sim1mLongConservative, computeOpportunityLabels1m,
  buildEq1hCandles, weightedAvailable, makeRng,
} from './lib_long_lab.mjs';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab/long_trigger_lab_r1');
const OUT = path.join(LAB, 'results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');

const D0 = Date.UTC(2025, 6, 1, 0, 0, 0);
const D1 = Date.UTC(2026, 11, 25, 23, 45, 0);
const MIN_QV24 = 5_000_000;
const ALPHA_MAX_QV24 = 50_000_000;
const DEDUP_MS = 12 * HOUR;

const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025', 'chunks_1m', 'gz'],
  ['token_scanner_2026_h1', 'metrics_h1', 'chunks_1m', 'gz'],
  ['token_scanner_90d_oos', 'metrics90d', 'chunks_1m', 'json'],
  ['token_scanner_90d', 'metrics90d', 'chunks_v2', 'json'],
];

const ARMS = [
  'V0_NATIVE_TOP18', 'V0_NATIVE_UNMASK', 'V0_EQ1H_15M', 'REF_5L_TREND_60', 'BASE_SIMPLE_MOM',
  'A1_UNMASK_SQZ', 'A2_RELAX_STRUCT', 'A3_SMOOTH_15M', 'A4_SMOOTH_EQ1H',
  'B1_RS_ACCEL_COIL', 'B2_PRE_BREAK_IGN', 'B3_COIL_SCORE',
  'C1_ABSORB_DEMAND', 'C2_CROWD_FUND_OI', 'C3_FLOW_CROWD_SCORE',
  'D1_TREND_PB_RECLAIM', 'D2_FAILED_BD_RECLAIM', 'D3_PULLBACK_SCORE',
  'EARLY_A3', 'EARLY_A4', 'EARLY_B3', 'EARLY_C3', 'EARLY_D3',
];

async function readJson(fp) {
  try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; }
}
async function readGzJson(fp) {
  try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; }
}
function dedupeSort15m(arr) {
  const mp = new Map();
  for (const r of arr) {
    const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && o > 0 && c > 0)) continue;
    mp.set(ts, [ts, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

function smaSlice(arr, endIdx, period) {
  if (endIdx + 1 < period) return null;
  let s = 0;
  for (let i = endIdx - period + 1; i <= endIdx; i++) s += arr[i];
  return s / period;
}
function stdSlice(arr, endIdx, period, m) {
  if (endIdx + 1 < period || m == null) return null;
  let s = 0;
  for (let i = endIdx - period + 1; i <= endIdx; i++) { const d = arr[i] - m; s += d * d; }
  return Math.sqrt(s / period);
}
function pctRankWindow(arr, endIdx, win, minN) {
  const v = arr[endIdx];
  if (!Number.isFinite(v)) return null;
  const st = Math.max(0, endIdx - win + 1);
  let cnt = 0, le = 0;
  for (let i = st; i <= endIdx; i++) {
    const x = arr[i];
    if (Number.isFinite(x)) { cnt++; if (x <= v) le++; }
  }
  return cnt >= minN ? le / cnt : null;
}
function medianWindow(arr, st, en) {
  const s = Math.max(0, st);
  const len = en - s + 1;
  if (len < 16) return null;
  const tmp = new Float64Array(len);
  let n = 0;
  for (let i = s; i <= en; i++) {
    const v = arr[i];
    if (v === v) tmp[n++] = v;
  }
  if (n < 16) return null;
  const sub = n === len ? tmp : tmp.subarray(0, n);
  sub.sort();
  const m = n >> 1;
  return n & 1 ? sub[m] : (sub[m - 1] + sub[m]) / 2;
}
function computeEmaSeries(closes, period) {
  const out = new Float64Array(closes.length);
  if (!closes.length) return out;
  const k = 2 / (period + 1);
  out[0] = closes[0];
  for (let i = 1; i < closes.length; i++) out[i] = closes[i] * k + out[i - 1] * (1 - k);
  return out;
}

await fs.mkdir(OUT, { recursive: true });
const tStart = Date.now();

// --- PASS 1: Load BTC + Build exact causal universe & Top-18 masks & cross-sectional peer medians ---
const symSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) {
  for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
    if (!f.endsWith('.json')) continue;
    const s = f.replace('.json', '');
    if (!isExcludedResMomSymbol(s)) symSet.add(s);
  }
}
const allSyms = [...symSet].sort();

// Index 1m chunk files per symbol (no duplication!)
const chunkIndex = new Map();
for (const [v, , chDir, kind] of VAULTS) {
  let subs = [];
  try { subs = (await fs.readdir(path.join(CACHE, v, chDir))).sort(); } catch { continue; }
  for (const sub of subs) {
    let files = [];
    try { files = await fs.readdir(path.join(CACHE, v, chDir, sub)); } catch { continue; }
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

// Per-timestamp records for LIVE_TOP18, BIN_TOP18, breadth, and peer median forward returns
// Forward returns stored ONLY in peerFwd (label-only, NEVER passed to signal functions!)
const tsRows = new Map(); // barOpenTs -> [{ sym, absChg, qv24 }]
const brMap = new Map();  // barOpenTs -> { n, up, fl8, fl15 }
const peerFwdAll = new Map();  // ts -> { 60:[], 240:[], 720:[], 1440:[] } (sampled hourly or every 15m? Every 1h bar saves 4x RAM!)
const peerFwdLowMid = new Map();
const validSyms = [];
const coinMeta = [];

for (const sym of allSyms) {
  if (sym === 'BTCUSDT') continue;
  const kArr = [];
  let oiCnt = 0;
  for (const [v, ms] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`));
    if (Array.isArray(k)) kArr.push(...k);
    const m = await readJson(path.join(CACHE, v, ms, `${sym}.json`));
    if (m?.oi1h) oiCnt += Object.keys(m.oi1h).length;
  }
  if (kArr.length < 500) continue; // keep even young listings >= ~5d!
  validSyms.push(sym);
  const kl = dedupeSort15m(kArr);
  coinMeta.push({ sym, bars15m: kl.length, fromIso: new Date(kl[0][0]).toISOString().slice(0, 10), toIso: new Date(kl.at(-1)[0]).toISOString().slice(0, 10), oiHours: oiCnt });
  const px = new Map();
  // Prefix quote volume sum by index assuming checking timestamp deltas
  const qvPref = new Float64Array(kl.length + 1);
  for (let i = 0; i < kl.length; i++) {
    px.set(kl[i][0], kl[i][4]);
    qvPref[i + 1] = qvPref[i] + kl[i][6];
  }
  for (let i = 48; i < kl.length; i++) {
    const ts = kl[i][0];
    if (ts < D0 || ts > D1) continue;
    const p24 = px.get(ts - DAY);
    if (!(p24 > 0)) continue;
    // qv24 over last 96 bars (or scaled if listing <96 bars? Wait: causal qv24 sums actual bars in [i-95..i])
    const qStart = Math.max(0, i - 95);
    const qv24 = qvPref[i + 1] - qvPref[qStart];
    if (qv24 < MIN_QV24) continue;
    const chg24 = ((kl[i][4] - p24) / p24) * 100;
    const absChg = Math.abs(chg24);
    let b = brMap.get(ts);
    if (!b) { b = { n: 0, up: 0, fl8: 0, fl15: 0 }; brMap.set(ts, b); }
    b.n++;
    if (chg24 > 0) b.up++;
    if (chg24 <= -8) b.fl8++;
    if (chg24 <= -15) b.fl15++;
    if (absChg >= 5) {
      let arr = tsRows.get(ts);
      if (!arr) { arr = []; tsRows.set(ts, arr); }
      arr.push([sym, absChg, qv24]);
    }
    // Label-only peer median forward returns sampled on exact UTC hours (:00) to keep RAM < 100MB
    if (ts % HOUR === 0) {
      const execPx = kl[i][4]; // approx bar close = next open for peer benchmark median
      if (execPx > 0) {
        let pf = peerFwdAll.get(ts);
        if (!pf) { pf = [[], [], [], []]; peerFwdAll.set(ts, pf); }
        let pl = qv24 < ALPHA_MAX_QV24 ? peerFwdLowMid.get(ts) : null;
        if (qv24 < ALPHA_MAX_QV24 && !pl) { pl = [[], [], [], []]; peerFwdLowMid.set(ts, pl); }
        const hs = [4, 16, 48, 96]; // 1h, 4h, 12h, 24h in 15m bars
        for (let hi = 0; hi < 4; hi++) {
          const pEnd = px.get(ts + hs[hi] * M15);
          if (pEnd > 0) {
            const ret = ((pEnd - execPx) / execPx) * 100;
            pf[hi].push(ret);
            if (pl) pl[hi].push(ret);
          }
        }
      }
    }
  }
}

// Freeze deterministic Top-18 sets per timestamp
const liveTop18 = new Map();
const binTop18 = new Map();
for (const [ts, arr] of tsRows.entries()) {
  arr.sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : b[2] !== a[2] ? b[2] - a[2] : (a[0] < b[0] ? -1 : 1)));
  liveTop18.set(ts, new Set(arr.slice(0, 18).map((x) => x[0])));
  const bArr = arr.filter((x) => x[1] >= 8).slice(0, 18);
  binTop18.set(ts, new Set(bArr.map((x) => x[0])));
}
tsRows.clear();

// Convert peerFwd lists to compact medians
const peerMedAll = new Map();
for (const [ts, arrs] of peerFwdAll.entries()) {
  peerMedAll.set(ts, arrs.map((a) => (a.length >= 10 ? r3(med(a)) : null)));
}
peerFwdAll.clear();
const peerMedLowMid = new Map();
for (const [ts, arrs] of peerFwdLowMid.entries()) {
  peerMedLowMid.set(ts, arrs.map((a) => (a.length >= 5 ? r3(med(a)) : null)));
}
peerFwdLowMid.clear();

console.log(`Pass 1 complete in ${((Date.now() - tStart) / 1000).toFixed(1)}s: ${validSyms.length} coins, ${brMap.size} timestamps, ${peerMedAll.size} hourly peer benches.`);

// --- PASS 2: Coin-by-coin sequential exact 1m + causal feature & arm evaluation ---
const wf18m = {
  totalBarsScanned: 0,
  passFullEligQv5m: 0,
  passHighVolBroad: 0,
  passAlphaLowMid: 0,
  passLiveTop18: 0,
  passBinTop18: 0,
  hasOi4hOnElig: 0,
  hasRealTaker1hOnElig: 0,
  hasBbPctile7dOnElig: 0,
  hasFundOnElig: 0,
  v0_spotCvdGe10: 0,
  v0_bosBull: 0,
  v0_isSqueeze: 0,
  v0_realMom: 0,
  v0_structAny: 0,
  v0_frLe2_5bp: 0,
  v0_longScoreGe75: 0,
  v0_longScore65_74: 0,
  v0_corePassNoScore: 0,
  v0_corePassAnd75: 0,
  v0_maskedBy: {},
  v0_firedUnmasked: 0,
  v0_firedTop18: 0,
  v0_nearMissOnlyScore: 0,
  v0_nearMissOnlyStruct: 0,
  v0_nearMissOnlySpot: 0,
  v0_nearMissOnlyFr: 0,
};

const evGz = zlib.createGzip();
const evFile = createWriteStream(path.join(OUT, '18m_events.jsonl.gz'));
evGz.pipe(evFile);
const epGz = zlib.createGzip();
const epFile = createWriteStream(path.join(OUT, '18m_opp_episodes.jsonl.gz'));
epGz.pipe(epFile);
const scoreGz = zlib.createGzip();
const scoreFile = createWriteStream(path.join(OUT, '18m_calib_samples.jsonl.gz'));
scoreGz.pipe(scoreFile);
const evStream = evGz;
const epStream = epGz;
const scoreSampleStream = scoreGz;

const armCountsRaw = Object.fromEntries(ARMS.map((a) => [a, 0]));
const armCountsDedup = Object.fromEntries(ARMS.map((a) => [a, 0]));
const armCensored = Object.fromEntries(ARMS.map((a) => [a, 0]));
const oppEpisodeCounts = { total12: 0, total8: 0, highVol12: 0, alpha12: 0, bySplit12: {} };
const cohortBaseStats = {
  FULL_ELIG: { n: 0, opp8: 0, opp12: 0, opp15: 0, oppSust: 0, ret1: [], ret4: [], ret12: [], ret24: [], exBtc24: [], net48: [] },
  HIGH_VOL_BROAD: { n: 0, opp8: 0, opp12: 0, opp15: 0, oppSust: 0, ret1: [], ret4: [], ret12: [], ret24: [], exBtc24: [], net48: [] },
  ALPHA_LOW_MID: { n: 0, opp8: 0, opp12: 0, opp15: 0, oppSust: 0, ret1: [], ret4: [], ret12: [], ret24: [], exBtc24: [], net48: [] },
};
const rngCal = makeRng(20261229);
const t2 = Date.now();

function addCohortSample(bucket, lbl, tr) {
  bucket.n++;
  if (lbl.opp8_5_8h === 1) bucket.opp8++;
  if (lbl.opp12_7_24h === 1) bucket.opp12++;
  if (lbl.opp15_8_48h === 1) bucket.opp15++;
  if (lbl.oppSust24 === 1) bucket.oppSust++;
  if (lbl.ret1h != null) bucket.ret1.push(lbl.ret1h);
  if (lbl.ret4h != null) bucket.ret4.push(lbl.ret4h);
  if (lbl.ret12h != null) bucket.ret12.push(lbl.ret12h);
  if (lbl.ret24h != null) bucket.ret24.push(lbl.ret24h);
  if (lbl.exBtc24h != null) bucket.exBtc24.push(lbl.exBtc24h);
  if (tr && !tr.censored) bucket.net48.push(tr.netPnlPct);
}

for (let ci = 0; ci < validSyms.length; ci++) {
  const sym = validSyms[ci];
  const kArr = [];
  const oi = {}, wh = {}, rt = {};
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
  const N = kl.length;
  if (N < 60) continue;
  const fundRaw = (await readJson(path.join(FDIR, `${sym}.json`))) || [];
  const fl = parseFundingList(fundRaw);
  const fp = buildFundingPrefix(fl);

  const idx15 = new Map();
  const px15 = new Map();
  const closes = new Float64Array(N);
  const qvs = new Float64Array(N);
  const qvPref = new Float64Array(N + 1);
  const tr15 = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    idx15.set(kl[i][0], i);
    px15.set(kl[i][0], kl[i][4]);
    closes[i] = kl[i][4];
    qvs[i] = kl[i][6];
    qvPref[i + 1] = qvPref[i] + kl[i][6];
    if (i === 0) tr15[i] = kl[i][2] - kl[i][3];
    else {
      const pc = kl[i - 1][4];
      tr15[i] = Math.max(kl[i][2] - kl[i][3], Math.abs(kl[i][2] - pc), Math.abs(kl[i][3] - pc));
    }
  }

  // Load real 1m bars + real perp takerBuyBaseVol into GC-free flat Float64Arrays!
  const m1Len = Math.floor((kl[N - 1][0] + 15 * M1 - D0) / M1) + 3000;
  const m1Base = kl[0][0] < D0 ? Math.floor(kl[0][0] / M1) * M1 : D0;
  const m1Tot = Math.max(1, Math.floor((kl[N - 1][0] + 49 * HOUR - m1Base) / M1));
  const m1O = new Float64Array(m1Tot);
  const m1H = new Float64Array(m1Tot);
  const m1L = new Float64Array(m1Tot);
  const m1C = new Float64Array(m1Tot);
  const tbArr = new Float64Array(N);
  const v1mArr = new Float64Array(N);
  const has1mTaker = new Uint8Array(N);
  for (const { fp: cfp, isGz } of (chunkIndex.get(sym) || [])) {
    const arr = isGz ? await readGzJson(cfp) : await readJson(cfp);
    if (!Array.isArray(arr)) continue;
    for (let j = 0; j < arr.length; j++) {
      const r = arr[j];
      const mts = +r[0];
      const cls = +r[4];
      if (!(mts > 0 && cls > 0)) continue;
      const mi = Math.floor((mts - m1Base) / M1);
      if (mi < 0 || mi >= m1Tot || m1O[mi] > 0) continue;
      m1O[mi] = +r[1]; m1H[mi] = +r[2]; m1L[mi] = +r[3]; m1C[mi] = cls;
      const bi = idx15.get(Math.floor(mts / M15) * M15);
      if (bi !== undefined) {
        v1mArr[bi] += (+r[5] || 0);
        tbArr[bi] += (+r[6] || 0);
        has1mTaker[bi] = 1;
      }
    }
  }
  const m1Tuple = [0, 0, 0, 0];
  const m1Map = {
    get(ts) {
      const mi = Math.floor((ts - m1Base) / M1);
      if (mi < 0 || mi >= m1Tot) return undefined;
      const o = m1O[mi];
      if (!(o > 0)) return undefined;
      return [o, m1H[mi], m1L[mi], m1C[mi]];
    },
    getOpen(ts) {
      const mi = Math.floor((ts - m1Base) / M1);
      if (mi < 0 || mi >= m1Tot) return 0;
      return m1O[mi];
    },
  };
  void m1Len; void m1Tuple;

  // Precompute 4-bar (1h-eq) aggregates once per bar index for O(1) eq1h lookups!
  const hi4 = new Float64Array(N);
  const lo4 = new Float64Array(N);
  const v4 = new Float64Array(N);
  for (let i = 3; i < N; i++) {
    let hh = kl[i - 3][2], ll = kl[i - 3][3], vv = 0;
    for (let j = i - 3; j <= i; j++) {
      if (kl[j][2] > hh) hh = kl[j][2];
      if (kl[j][3] < ll) ll = kl[j][3];
      vv += kl[j][5] || 0;
    }
    hi4[i] = hh; lo4[i] = ll; v4[i] = vv;
  }

  // Precompute causal indicators
  const bbWidth = new Float64Array(N);
  bbWidth.fill(NaN);
  const atr14 = new Float64Array(N);
  atr14.fill(NaN);
  const atr16 = new Float64Array(N); // 4h
  atr16.fill(NaN);
  const atr96 = new Float64Array(N); // 24h
  atr96.fill(NaN);
  let trSum14 = 0, trSum16 = 0, trSum96 = 0;
  for (let i = 0; i < N; i++) {
    trSum14 += tr15[i]; if (i >= 14) trSum14 -= tr15[i - 14];
    trSum16 += tr15[i]; if (i >= 16) trSum16 -= tr15[i - 16];
    trSum96 += tr15[i]; if (i >= 96) trSum96 -= tr15[i - 96];
    if (i >= 13) atr14[i] = trSum14 / 14;
    if (i >= 15) atr16[i] = trSum16 / 16;
    if (i >= 95) atr96[i] = trSum96 / 96;
    if (i >= 19) {
      const m = smaSlice(closes, i, 20);
      const sd = stdSlice(closes, i, 20, m);
      if (m > 0 && sd != null) bbWidth[i] = (4 * sd) / m;
    }
  }
  const ema16 = computeEmaSeries(closes, 16);   // 4h
  const ema32 = computeEmaSeries(closes, 32);   // 8h
  const ema96 = computeEmaSeries(closes, 96);   // 24h
  const ema192 = computeEmaSeries(closes, 192); // 48h

  // Precompute prefix sums for real taker flow & 24h VWAP
  const v1Pref = new Float64Array(N + 1);
  const tbPref = new Float64Array(N + 1);
  const h1CntPref = new Uint32Array(N + 1);
  const pvPref = new Float64Array(N + 1);
  const vPref = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) {
    v1Pref[i + 1] = v1Pref[i] + v1mArr[i];
    tbPref[i + 1] = tbPref[i] + tbArr[i];
    h1CntPref[i + 1] = h1CntPref[i] + has1mTaker[i];
    const tp = (kl[i][2] + kl[i][3] + kl[i][4]) / 3;
    pvPref[i + 1] = pvPref[i] + tp * kl[i][5];
    vPref[i + 1] = vPref[i] + kl[i][5];
  }
  const takerImbRange = (st, en, minBars) => {
    if (st < 0 || en < st) return null;
    const nBars = h1CntPref[en + 1] - h1CntPref[st];
    if (nBars < minBars) return null;
    const totV = v1Pref[en + 1] - v1Pref[st];
    if (!(totV > 0)) return null;
    const tb = tbPref[en + 1] - tbPref[st];
    return ((2 * tb - totV) / totV) * 100;
  };

  // Precompute candle array objects once for evaluateToken
  const candleObjs = kl.map((b) => ({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }));

  // Label-only helper: max high over next 96 bars (24h) for exact fast OPP pre-filter
  const lastEp12Ts = { v: -Infinity };
  const lastEp8Ts = { v: -Infinity };
  const lastArmTs = Object.fromEntries(ARMS.map((a) => [a, -Infinity]));

  // Track coin-level trade & label memo to avoid recomputing if multiple arms fire at same k
  const labelMemo = new Map();
  const tradeMemo = new Map();
  const getLabel = (k, execTs) => {
    if (labelMemo.has(k)) return labelMemo.get(k);
    const lbl = computeOpportunityLabels1m(execTs, m1Map, px15, btcPx);
    labelMemo.set(k, lbl);
    return lbl;
  };
  const getTrades = (k, execTs) => {
    if (tradeMemo.has(k)) return tradeMemo.get(k);
    const t48 = sim1mLongConservative(execTs, m1Map, fp, { holdMin: 2880, slFrac: 0.15, tpFrac: 0, rtFeePct: 0.40, slOvershootFrac: 0.02 });
    const t24 = sim1mLongConservative(execTs, m1Map, fp, { holdMin: 1440, slFrac: 0.10, tpFrac: 0, rtFeePct: 0.40, slOvershootFrac: 0.02 });
    const t2x = sim1mLongConservative(execTs, m1Map, fp, { holdMin: 2880, slFrac: 0.15, tpFrac: 0, rtFeePct: 0.80, slOvershootFrac: 0.04 });
    const out = { t48, t24, t2x };
    tradeMemo.set(k, out);
    return out;
  };

  // Walk bars starting at honest k = 48
  for (let k = 48; k < N; k++) {
    const barOpenTs = kl[k][0];
    if (barOpenTs < D0 || barOpenTs > D1) continue;
    wf18m.totalBarsScanned++;

    const decisionTs = barOpenTs + M15; // exact closed bar timestamp
    const execTs = decisionTs;          // next executable 1m open
    const sp48 = splitOf18m(execTs, 48 * HOUR);
    const p24 = px15.get(barOpenTs - DAY);
    if (!(p24 > 0)) continue;
    const c = kl[k][4], o = kl[k][1], h = kl[k][2], l = kl[k][3];
    const qStart = Math.max(0, k - 95);
    const qv24 = qvPref[k + 1] - qvPref[qStart];
    if (qv24 < MIN_QV24) continue;
    wf18m.passFullEligQv5m++;

    const chg24 = ((c - p24) / p24) * 100;
    const atrPct15 = Number.isFinite(atr14[k]) && c > 0 ? (atr14[k] / c) * 100 : null;
    const isHighVol = Math.abs(chg24) >= 5 || (atrPct15 != null && atrPct15 >= 1.5);
    const isAlpha = qv24 < ALPHA_MAX_QV24;
    const inLiveTop18 = Boolean(liveTop18.get(barOpenTs)?.has(sym));
    const inBinTop18 = Boolean(binTop18.get(barOpenTs)?.has(sym));
    if (isHighVol) wf18m.passHighVolBroad++;
    if (isAlpha) wf18m.passAlphaLowMid++;
    if (inLiveTop18) wf18m.passLiveTop18++;
    if (inBinTop18) wf18m.passBinTop18++;

    // --- Strictly causal independent OPP episodes (label-only!) ---
    if (k + 1 < N && (barOpenTs - lastEp12Ts.v >= DEDUP_MS || barOpenTs - lastEp8Ts.v >= DEDUP_MS)) {
      // Exact necessary condition before scanning 1m: 15m high must reach +8% (in 32 bars) or +12% (in 96 bars)
      let hi8 = 0, hi24 = 0;
      const e32 = Math.min(N, k + 33), e96 = Math.min(N, k + 97);
      for (let j = k + 1; j < e96; j++) {
        if (kl[j][2] > hi24) hi24 = kl[j][2];
        if (j < e32 && kl[j][2] > hi8) hi8 = kl[j][2];
      }
      const b0Open = m1Map.getOpen(execTs);
      if (b0Open > 0 && ((barOpenTs - lastEp12Ts.v >= DEDUP_MS && hi24 >= b0Open * 1.12) || (barOpenTs - lastEp8Ts.v >= DEDUP_MS && hi8 >= b0Open * 1.08))) {
        const lbl = getLabel(k, execTs);
        if (lbl) {
          if (barOpenTs - lastEp8Ts.v >= DEDUP_MS && lbl.opp8_5_8h === 1) {
            lastEp8Ts.v = barOpenTs;
            oppEpisodeCounts.total8++;
            epStream.write(`${JSON.stringify({ kind: 'OPP8', sym, t0ExecTs: execTs, split: sp48, ePx: lbl.ePx, peakPx24: lbl.peakPx24, mfe24Pct: lbl.mfe24Pct, isHighVol, isAlpha, chg24: r2(chg24), qv24: Math.round(qv24) })}\n`);
          }
          if (barOpenTs - lastEp12Ts.v >= DEDUP_MS && lbl.opp12_7_24h === 1) {
            lastEp12Ts.v = barOpenTs;
            oppEpisodeCounts.total12++;
            if (isHighVol) oppEpisodeCounts.highVol12++;
            if (isAlpha) oppEpisodeCounts.alpha12++;
            oppEpisodeCounts.bySplit12[sp48] = (oppEpisodeCounts.bySplit12[sp48] || 0) + 1;
            epStream.write(`${JSON.stringify({ kind: 'OPP12', sym, t0ExecTs: execTs, split: sp48, ePx: lbl.ePx, peakPx24: lbl.peakPx24, mfe24Pct: lbl.mfe24Pct, oppSust24: lbl.oppSust24, isHighVol, isAlpha, chg24: r2(chg24), qv24: Math.round(qv24) })}\n`);
          }
        }
      }
    }

    // --- Strictly causal features (NO future info!) ---
    const fInfo = lastFundingCausal(fl, decisionTs);
    const fundRaw = fInfo ? fInfo.rateRaw : null;
    const fund8hEq = fInfo ? fInfo.rate8hEq : null;
    if (fInfo) wf18m.hasFundOnElig++;

    // C-LAB-02 FIX: strictly closed prior UTC hour on ALL 4/4 15m bars!
    const mTs = Math.floor(barOpenTs / HOUR) * HOUR - HOUR;
    const oiNow = oi[mTs] > 0 ? +oi[mTs] : null;
    const oi1hAgo = oi[mTs - HOUR] > 0 ? +oi[mTs - HOUR] : null;
    const oi4hAgo = oi[mTs - 4 * HOUR] > 0 ? +oi[mTs - 4 * HOUR] : null;
    const oiChg1h = oiNow != null && oi1hAgo != null ? ((oiNow - oi1hAgo) / oi1hAgo) * 100 : null;
    const oiChg4h = oiNow != null && oi4hAgo != null ? ((oiNow - oi4hAgo) / oi4hAgo) * 100 : null;
    if (oiChg4h != null) wf18m.hasOi4hOnElig++;
    const whaleRatio = wh[mTs] > 0 ? +wh[mTs] : null;
    const retailPct = Number.isFinite(+rt[mTs]) && +rt[mTs] > 0 ? +rt[mTs] : null;

    const rImb15m = takerImbRange(k, k, 1);
    const rImb1h = takerImbRange(k - 3, k, 4);
    const rImb3h = takerImbRange(k - 11, k, 9);
    const rImbPrev3h = takerImbRange(k - 15, k - 4, 9);
    const rImbDelta = rImb1h != null && rImbPrev3h != null ? rImb1h - rImbPrev3h : null;
    if (rImb1h != null) wf18m.hasRealTaker1hOnElig++;

    const bbPct7d = Number.isFinite(bbWidth[k]) ? pctRankWindow(bbWidth, k, 672, 192) : null;
    if (bbPct7d != null) wf18m.hasBbPctile7dOnElig++;

    const p15m = px15.get(barOpenTs - M15);
    const p1h = px15.get(barOpenTs - HOUR);
    const p4h = px15.get(barOpenTs - 4 * HOUR);
    const p12h = px15.get(barOpenTs - 12 * HOUR);
    const p48h = px15.get(barOpenTs - 48 * HOUR);
    const p72h = px15.get(barOpenTs - 72 * HOUR);
    const ret15m = p15m > 0 ? ((c - p15m) / p15m) * 100 : null;
    const ret1h = p1h > 0 ? ((c - p1h) / p1h) * 100 : null;
    const ret4h = p4h > 0 ? ((c - p4h) / p4h) * 100 : null;
    const ret12h = p12h > 0 ? ((c - p12h) / p12h) * 100 : null;
    const ret48h = p48h > 0 ? ((c - p48h) / p48h) * 100 : null;
    const ret72h = p72h > 0 ? ((c - p72h) / p72h) * 100 : null;

    const bNow = btcPx.get(barOpenTs);
    const b1h = btcPx.get(barOpenTs - HOUR);
    const b4h = btcPx.get(barOpenTs - 4 * HOUR);
    const b12h = btcPx.get(barOpenTs - 12 * HOUR);
    const b24h = btcPx.get(barOpenTs - DAY);
    const b48h = btcPx.get(barOpenTs - 48 * HOUR);
    const btcRet1h = bNow > 0 && b1h > 0 ? ((bNow - b1h) / b1h) * 100 : null;
    const btcRet4h = bNow > 0 && b4h > 0 ? ((bNow - b4h) / b4h) * 100 : null;
    const btcRet12h = bNow > 0 && b12h > 0 ? ((bNow - b12h) / b12h) * 100 : null;
    const btcRet24h = bNow > 0 && b24h > 0 ? ((bNow - b24h) / b24h) * 100 : null;
    const btcRet48h = bNow > 0 && b48h > 0 ? ((bNow - b48h) / b48h) * 100 : null;

    const rs1h = ret1h != null && btcRet1h != null ? ret1h - btcRet1h : null;
    const rs4h = ret4h != null && btcRet4h != null ? ret4h - btcRet4h : null;
    const rs12h = ret12h != null && btcRet12h != null ? ret12h - btcRet12h : null;
    const rs24h = btcRet24h != null ? chg24 - btcRet24h : null;
    const rs48h = ret48h != null && btcRet48h != null ? ret48h - btcRet48h : null;
    const rsAccel = rs4h != null && rs12h != null ? rs4h - rs12h / 3 : null;

    const clv = h > l ? (c - l) / (h - l) : 0.5;
    const br = brMap.get(barOpenTs);
    const flPct = br && br.n > 0 ? (br.fl8 / br.n) * 100 : null;
    const upBrPct = br && br.n > 0 ? (br.up / br.n) * 100 : null;

    // 24h range high/low & VWAP24 & z48h
    let hi24p = -Infinity, lo24p = Infinity;
    const st24 = Math.max(0, k - 95);
    for (let i = st24; i <= k; i++) {
      if (kl[i][2] > hi24p) hi24p = kl[i][2];
      if (kl[i][3] < lo24p) lo24p = kl[i][3];
    }
    const posIn24 = hi24p > lo24p ? (c - lo24p) / (hi24p - lo24p) : 0.5;
    const ddFrom24High = hi24p > 0 ? ((hi24p - c) / hi24p) * 100 : 0;
    const v24Sum = vPref[k + 1] - vPref[st24];
    const vwap24 = v24Sum > 0 ? (pvPref[k + 1] - pvPref[st24]) / v24Sum : c;
    const atr4hPct = Number.isFinite(atr16[k]) && c > 0 ? (atr16[k] / c) * 100 : null;
    const atr24hPct = Number.isFinite(atr96[k]) && c > 0 ? (atr96[k] / c) * 100 : null;
    const atrRatio4v24 = atr4hPct != null && atr24hPct != null && atr24hPct > 0 ? atr4hPct / atr24hPct : null;
    const distVwap24Atr = Number.isFinite(atr14[k]) && atr14[k] > 0 ? (c - vwap24) / atr14[k] : null;
    const st24Prev = Math.max(0, k - 96);
    const v24PrevSum = vPref[k] - vPref[st24Prev];
    const vwap24Prev = v24PrevSum > 0 ? (pvPref[k] - pvPref[st24Prev]) / v24PrevSum : vwap24;

    // 48h z-score (192 bars)
    let z48h = null;
    if (k >= 191) {
      const m48 = smaSlice(closes, k, 192);
      const sd48 = stdSlice(closes, k, 192, m48);
      if (sd48 > 0) z48h = (c - m48) / sd48;
    }

    // Prior 24h median quote volume (strictly < k)
    const volMed24 = k >= 20 ? medianWindow(qvs, k - 96, k - 1) : null;
    const volRatio15m = volMed24 != null && volMed24 > 0 ? qvs[k] / volMed24 : null;

    const sma20 = k >= 19 ? smaSlice(closes, k, 20) : null;

    // Periodic unbiased cohort baseline & calibration sampling (1-in-16 hourly bars ~ every 16h/coin -> ~12k samples!)
    if (barOpenTs % HOUR === 0 && rngCal() < 0.08) {
      const lbl = getLabel(k, execTs);
      if (lbl) {
        const tr = getTrades(k, execTs).t48;
        addCohortSample(cohortBaseStats.FULL_ELIG, lbl, tr);
        if (isHighVol) addCohortSample(cohortBaseStats.HIGH_VOL_BROAD, lbl, tr);
        if (isAlpha) addCohortSample(cohortBaseStats.ALPHA_LOW_MID, lbl, tr);
      }
    }

    // --- Fast exact Vanilla 15m core math (calls real evaluateToken() whenever candidate can fire + parity check!) ---
    // Exact candle CVD proxy (12 bars) when real taker 3h unavailable
    let effCvd12 = rImb3h;
    if (effCvd12 == null) {
      let buyV = 0, sellV = 0;
      for (let i = Math.max(0, k - 11); i <= k; i++) {
        const rng = Math.max(kl[i][2] - kl[i][3], 1e-9);
        const bs = clamp((kl[i][4] - kl[i][3]) / rng, 0, 1);
        buyV += kl[i][5] * bs; sellV += kl[i][5] * (1 - bs);
      }
      effCvd12 = buyV + sellV > 0 ? Number((((buyV - sellV) / (buyV + sellV)) * 100).toFixed(1)) : 0;
    }
    const cSpot = effCvd12 >= 10;
    const cFr = (fundRaw ?? 0) <= 0.00025;
    const isSqz15 = Number.isFinite(bbWidth[k]) && bbWidth[k] < 0.045;
    let pHi15 = -Infinity, pLo15 = Infinity;
    for (let i = Math.max(0, k - 23); i <= Math.max(0, k - 3); i++) {
      if (kl[i][2] > pHi15) pHi15 = kl[i][2];
      if (kl[i][3] < pLo15) pLo15 = kl[i][3];
    }
    const bosBull15 = c > pHi15 && kl[k - 1][4] >= pHi15 * 0.99;
    const sfpLow15 = (kl[k - 2][3] < pLo15 && kl[k - 2][4] > pLo15) || (kl[k - 1][3] < pLo15 && kl[k - 1][4] > pLo15) || (l < pLo15 && c > pLo15);
    const pChgRec = ((c - kl[k - 4][4]) / kl[k - 4][4]) * 100;
    const isRealMom15 = pChgRec >= 1.2 && (oiChg4h ?? 0) >= 2.0 && effCvd12 >= 8 && effCvd12 >= 5;
    const cStruct = bosBull15 || isSqz15 || isRealMom15;
    // Fast exact upper-bound VWAP15 + trend15 (anchored 48-bar VWAP from indicators.js)
    const sl48s = Math.max(0, k - 47);
    let mnL15 = Infinity, mnI15 = sl48s, mxH15 = -Infinity, mxI15 = sl48s;
    for (let i = sl48s; i <= k; i++) {
      if (kl[i][3] < mnL15) { mnL15 = kl[i][3]; mnI15 = i; }
      if (kl[i][2] > mxH15) { mxH15 = kl[i][2]; mxI15 = i; }
    }
    let aI15 = c >= (mnL15 + mxH15) / 2 ? mnI15 : mxI15;
    if (k + 1 - aI15 < 6) aI15 = Math.max(sl48s, k + 1 - 12);
    let cpv15 = 0, cv15 = 0;
    for (let i = aI15; i <= k; i++) {
      const vv = Math.max(kl[i][5], 1e-9);
      cpv15 += ((kl[i][2] + kl[i][3] + kl[i][4]) / 3) * vv;
      cv15 += vv;
    }
    const vwap15 = cv15 > 0 ? cpv15 / cv15 : c;
    const aboveVwap15 = vwap15 > 0 && c >= vwap15;
    let s5_15 = 0, s14_15 = 0;
    for (let i = k - 13; i <= k; i++) { s14_15 += closes[i]; if (i >= k - 4) s5_15 += closes[i]; }
    const isUp15 = (s5_15 / 5) > (s14_15 / 14) * 1.015;
    // Exact longScore formula (hasOnChainData=false, obi=0, spot===perp -> exact match to stateMachine.js!)
    const fR = fundRaw ?? 0;
    const oiC = oiChg4h ?? 0;
    const isExtPos = fR >= 0.0005;
    const isDeepNeg = fR <= -0.002;
    let dB = 40;
    if (oiC > 3 && !isExtPos && fR <= 0.0002) dB += 30;
    else if (oiC >= 1 && !isExtPos && fR <= 0.00025) dB += 15;
    if (isDeepNeg && oiC > 4) dB += 25;
    let fB = 40;
    if (effCvd12 >= 10) fB += 35; else if (effCvd12 >= 5) fB += 20;
    let sB = 40;
    if (isSqz15 && bosBull15) sB += 35;
    if (aboveVwap15 && isUp15) sB += 20;
    if (sfpLow15 || (chg24 <= -14 && oiC <= -8)) sB += 25;
    let cB = 50;
    if ((rs24h ?? 0) >= 3) cB += 30;
    if (chg24 > 60) cB -= 15;
    if (fInfo?.nextTs && fInfo.nextTs > decisionTs && Math.round((fInfo.nextTs - decisionTs) / 60000) <= 30 && fR < -0.002) cB += 15;
    const estLongScore = Math.round((clamp(dB, 0, 100) * 30 + clamp(fB, 0, 100) * 30 + clamp(sB, 0, 100) * 30 + clamp(cB, 0, 100) * 10) / 100);
    const cScore75 = estLongScore >= 75;

    // Exact waterfall accounting
    if (cSpot) wf18m.v0_spotCvdGe10++;
    if (bosBull15) wf18m.v0_bosBull++;
    if (isSqz15) wf18m.v0_isSqueeze++;
    if (isRealMom15) wf18m.v0_realMom++;
    if (cStruct) wf18m.v0_structAny++;
    if (cFr) wf18m.v0_frLe2_5bp++;
    if (cScore75) wf18m.v0_longScoreGe75++;
    else if (estLongScore >= 65) wf18m.v0_longScore65_74++;

    const bos1Bar = pHi15 > 0 && c > pHi15;
    const relSqueeze = bbPct7d != null && bbPct7d <= 0.25;
    const needRealEval = cSpot && cFr && estLongScore >= 72;
    let ev15 = null;
    let st15 = 'CHOP_NO_TRADE';
    let v0LongScore = estLongScore;
    if (needRealEval) {
      const candles60 = candleObjs.slice(Math.max(0, k - 59), k + 1);
      ev15 = evaluateToken({
        symbol: sym,
        exchange: 'BINANCE_ARCHIVE_PROXY',
        price: c,
        change24hPct: chg24,
        quoteVolume24h: qv24,
        candles: candles60,
        fundingRate: fR,
        fundingVelocity: fInfo ? fInfo.rateRaw - fInfo.prevRateRaw : 0,
        nextFundingTimeMs: fInfo?.nextTs || 0,
        oiUsd: oiNow ?? 0,
        oiChangePct: oiC,
        oiDivergenceBearish: false,
        perpSpotBasisPct: 0,
        topTraderLongShortRatio: whaleRatio ?? 1.0,
        retailLongRatioPct: retailPct ?? 50,
        spotCvdSlope: effCvd12,
        perpCvdSlope: effCvd12,
        orderBook: { bids: [], asks: [] },
        spoofFlipDetected: false,
        liqFlushDetected: chg24 <= -14 && oiC <= -8,
        hasOnChainData: false,
        btcRelativeStrengthPct: rs24h ?? 0,
        sectorLaggardAlert: false,
        pumpAgeLegs: chg24 > 60 ? 3 : chg24 > 25 ? 2 : 1,
        evaluatedAtMs: decisionTs,
      });
      st15 = ev15.state.code;
      v0LongScore = ev15.longScore;
    }

    const corePass = cSpot && cStruct && cFr;
    if (corePass) wf18m.v0_corePassNoScore++;
    if (corePass && v0LongScore >= 75) {
      wf18m.v0_corePassAnd75++;
      if (st15 === 'STRONG_LONG') {
        wf18m.v0_firedUnmasked++;
        if (inLiveTop18) wf18m.v0_firedTop18++;
      } else {
        wf18m.v0_maskedBy[st15] = (wf18m.v0_maskedBy[st15] || 0) + 1;
      }
    } else {
      const nFail = [!cSpot, !cStruct, !cFr, !(v0LongScore >= 75)].filter(Boolean).length;
      if (nFail === 1) {
        if (!(v0LongScore >= 75)) wf18m.v0_nearMissOnlyScore++;
        else if (!cStruct) wf18m.v0_nearMissOnlyStruct++;
        else if (!cSpot) wf18m.v0_nearMissOnlySpot++;
        else if (!cFr) wf18m.v0_nearMissOnlyFr++;
      }
    }

    // Fast exact 1h-equivalent Vanilla & A4 structure using precomputed hi4/lo4/v4!
    let v0Eq1hFired = false;
    let v0Eq1hScore = null;
    let sStructA4Score = null;
    if (k >= 239) {
      // 60 eq1h bars end at k, k-4, k-8, ..., k-236
      const hBase = k - 236;
      let mnL = Infinity, mnIdx = 12, mxH = -Infinity, mxIdx = 12;
      for (let hIdx = 12; hIdx < 60; hIdx++) {
        const bi = hBase + hIdx * 4;
        if (lo4[bi] < mnL) { mnL = lo4[bi]; mnIdx = hIdx; }
        if (hi4[bi] > mxH) { mxH = hi4[bi]; mxIdx = hIdx; }
      }
      let aIdx = c >= (mnL + mxH) / 2 ? mnIdx : mxIdx;
      if (60 - aIdx < 6) aIdx = 48;
      let cPV = 0, cV = 0;
      for (let hIdx = aIdx; hIdx < 60; hIdx++) {
        const bi = hBase + hIdx * 4;
        const vv = Math.max(v4[bi], 1e-9);
        cPV += ((hi4[bi] + lo4[bi] + kl[bi][4]) / 3) * vv;
        cV += vv;
      }
      const vwap1h = cV > 0 ? cPV / cV : c;
      const aboveVwap1h = vwap1h > 0 && c >= vwap1h;
      let sm5 = 0, sm14 = 0, sm20 = 0;
      for (let hIdx = 40; hIdx < 60; hIdx++) {
        const cl = kl[hBase + hIdx * 4][4];
        sm20 += cl;
        if (hIdx >= 46) sm14 += cl;
        if (hIdx >= 55) sm5 += cl;
      }
      sm5 /= 5; sm14 /= 14; sm20 /= 20;
      let var20 = 0;
      for (let hIdx = 40; hIdx < 60; hIdx++) { const d = kl[hBase + hIdx * 4][4] - sm20; var20 += d * d; }
      const isSqz1h = sm20 > 0 && (4 * Math.sqrt(var20 / 20)) / sm20 < 0.045;
      const isUp1h = sm5 > sm14 * 1.015;
      let pHi1h = -Infinity, pLo1h = Infinity;
      for (let hIdx = 36; hIdx < 57; hIdx++) {
        const bi = hBase + hIdx * 4;
        if (hi4[bi] > pHi1h) pHi1h = hi4[bi];
        if (lo4[bi] < pLo1h) pLo1h = lo4[bi];
      }
      const bos1h = c > pHi1h && kl[k - 4][4] >= pHi1h * 0.99;
      const sfpLo1h = (lo4[k - 8] < pLo1h && kl[k - 8][4] > pLo1h) || (lo4[k - 4] < pLo1h && kl[k - 4][4] > pLo1h) || (lo4[k] < pLo1h && c > pLo1h);
      sStructA4Score = weightedAvailable([
        [0.4, aboveVwap1h ? (isUp1h ? 1 : 0.65) : 0.2],
        [0.35, bos1h ? 1 : (isSqz1h ? 0.75 : (sfpLo1h ? 0.85 : 0.25))],
        [0.25, ramp(clv, 0.2, 0.85)],
      ]).score;

      // Exact eq1h Vanilla only when fast precondition holds
      if (cSpot && cFr) {
        let sB1h = 40;
        if (isSqz1h && bos1h) sB1h += 35;
        if (aboveVwap1h && isUp1h) sB1h += 20;
        if (sfpLo1h || (chg24 <= -14 && oiC <= -8)) sB1h += 25;
        const est1h = Math.round((clamp(dB, 0, 100) * 30 + clamp(fB, 0, 100) * 30 + clamp(sB1h, 0, 100) * 30 + clamp(cB, 0, 100) * 10) / 100);
        v0Eq1hScore = est1h;
        if (est1h >= 72) {
          const eq1h = buildEq1hCandles(kl, k, 60);
          const ev1h = evaluateToken({
            symbol: sym, exchange: 'BINANCE_ARCHIVE_PROXY', price: c, change24hPct: chg24, quoteVolume24h: qv24,
            candles: eq1h, fundingRate: fR, fundingVelocity: fInfo ? fInfo.rateRaw - fInfo.prevRateRaw : 0,
            nextFundingTimeMs: fInfo?.nextTs || 0, oiUsd: oiNow ?? 0, oiChangePct: oiC, oiDivergenceBearish: false,
            perpSpotBasisPct: 0, topTraderLongShortRatio: whaleRatio ?? 1.0, retailLongRatioPct: retailPct ?? 50,
            spotCvdSlope: effCvd12, perpCvdSlope: effCvd12, orderBook: { bids: [], asks: [] },
            spoofFlipDetected: false, liqFlushDetected: chg24 <= -14 && oiC <= -8, hasOnChainData: false,
            btcRelativeStrengthPct: rs24h ?? 0, sectorLaggardAlert: false, pumpAgeLegs: chg24 > 60 ? 3 : chg24 > 25 ? 2 : 1,
            evaluatedAtMs: decisionTs,
          });
          v0Eq1hFired = ev1h.state.code === 'STRONG_LONG';
          v0Eq1hScore = ev1h.longScore;
        }
      }
    }

    // --- Arm flags & continuous scores ---
    const trig = {};
    const scoreOf = {};

    // Baselines
    trig.V0_NATIVE_TOP18 = st15 === 'STRONG_LONG' && inLiveTop18;
    scoreOf.V0_NATIVE_TOP18 = v0LongScore;
    trig.V0_NATIVE_UNMASK = st15 === 'STRONG_LONG';
    scoreOf.V0_NATIVE_UNMASK = v0LongScore;
    trig.V0_EQ1H_15M = v0Eq1hFired;
    scoreOf.V0_EQ1H_15M = v0Eq1hScore;

    // Existing shared strongLong.js 5L reference (causal!)
    let ref5L = false, ref5LScore = null;
    if (oiChg4h != null && fundRaw != null && qv24 >= 25_000_000 && k >= 60) {
      const oi24Ago = oi[mTs - 24 * HOUR] > 0 ? +oi[mTs - 24 * HOUR] : oiNow;
      const oi24 = oi24Ago > 0 && oiNow != null ? ((oiNow - oi24Ago) / oi24Ago) * 100 : 0;
      const res5 = evaluateStrongLong5LTrend(
        {
          price: c,
          change24hPct: chg24,
          quoteVolume24h: qv24,
          candles: candleObjs.slice(Math.max(0, k - 59), k + 1),
          fundingRate: fundRaw,
          oiUsd: oiNow ?? 0,
          oiChangePct: oiChg1h ?? 0,
          oiChange1hPct: oiChg1h ?? 0,
          oiChange24hPct: oi24,
          spotCvdSlope: rImb1h ?? 0,
          perpCvdSlope: rImb15m ?? 0,
          btcRelativeStrengthPct: rs24h ?? 0,
          hasSpotData: false,
          hasOrderBook: false,
          hasOiData: true,
        },
        {
          useLastBar: true,
          btcChange1hPct: btcRet1h ?? 0,
          btcChange4hPct: btcRet4h ?? 0,
          btcChange24hPct: btcRet24h ?? 0,
          rs4hPct: rs4h ?? 0,
          taker1mPct: rImb15m,
          taker15mPct: rImb1h,
        }
      );
      ref5L = res5.enter;
      ref5LScore = res5.score;
    }
    trig.REF_5L_TREND_60 = ref5L;
    scoreOf.REF_5L_TREND_60 = ref5LScore;

    trig.BASE_SIMPLE_MOM = ret4h != null && ret4h >= 3.0 && sma20 != null && c > sma20 && rs4h != null && rs4h > 0 && chg24 <= 30;
    scoreOf.BASE_SIMPLE_MOM = ret4h != null ? clamp(50 + ret4h * 4, 0, 100) : null;

    // Family A: Vanilla gate ablations + smooth scores (NO fabricated missing fields!)
    const higherOtherThanSqz = ['FORCE_EXIT', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT', 'NEAR_EXHAUSTION'].includes(st15);
    trig.A1_UNMASK_SQZ = corePass && v0LongScore >= 75 && !higherOtherThanSqz;
    scoreOf.A1_UNMASK_SQZ = v0LongScore;

    trig.A2_RELAX_STRUCT = cSpot && (bos1Bar || relSqueeze || isRealMom15) && cFr && v0LongScore >= 75 && !['FORCE_EXIT', 'SQUEEZE_TRAP', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'FLIP_SHORT', 'NEAR_EXHAUSTION'].includes(st15);
    scoreOf.A2_RELAX_STRUCT = v0LongScore;

    // A3_SMOOTH_15M: continuous linear ramps over SAME Vanilla factors (missing OI/flow = null, NEVER 0!)
    const sDerivA = weightedAvailable([
      [0.6, oiChg4h != null ? ramp(oiChg4h, -1, 6) : null],
      [0.4, fund8hEq != null ? 1 - ramp(fund8hEq, -0.0015, 0.0004) : null],
    ]);
    const sFlowA = rImb3h != null ? ramp(rImb3h, -5, 25) : null;
    const sStructA = weightedAvailable([
      [0.4, aboveVwap15 ? (isUp15 ? 1 : 0.65) : 0.2],
      [0.35, bos1Bar ? 1 : (relSqueeze ? 0.75 : (sfpLow15 ? 0.85 : 0.25))],
      [0.25, ramp(clv, 0.2, 0.85)],
    ]);
    const sCtxA = rs24h != null ? ramp(rs24h, -1, 6) : null;
    const wA3 = weightedAvailable([
      [0.30, sDerivA.score != null ? sDerivA.score / 100 : null],
      [0.30, sFlowA],
      [0.30, sStructA.score != null ? sStructA.score / 100 : null],
      [0.10, sCtxA],
    ]);
    const scA3 = wA3.cov >= 0.60 ? wA3.score : null;
    scoreOf.A3_SMOOTH_15M = scA3;
    scoreOf.EARLY_A3 = scA3;
    trig.EARLY_A3 = scA3 != null && scA3 >= 60;
    trig.A3_SMOOTH_15M = scA3 != null && scA3 >= 70 && fund8hEq != null && fund8hEq <= 0.00025 && rImb3h != null && rImb3h >= 5;

    // A4_SMOOTH_EQ1H: same smooth ramps evaluated on 1h-equivalent structure
    let scA4 = null;
    if (sStructA4Score != null) {
      const wA4 = weightedAvailable([
        [0.30, sDerivA.score != null ? sDerivA.score / 100 : null],
        [0.30, sFlowA],
        [0.30, sStructA4Score / 100],
        [0.10, sCtxA],
      ]);
      scA4 = wA4.cov >= 0.60 ? wA4.score : null;
    }
    scoreOf.A4_SMOOTH_EQ1H = scA4;
    scoreOf.EARLY_A4 = scA4;
    trig.EARLY_A4 = scA4 != null && scA4 >= 60;
    trig.A4_SMOOTH_EQ1H = scA4 != null && scA4 >= 70 && fund8hEq != null && fund8hEq <= 0.00025 && rImb3h != null && rImb3h >= 5;

    // Family B: RS Acceleration + Volatility Compression / Breakout Anticipation
    trig.B1_RS_ACCEL_COIL = bbPct7d != null && bbPct7d <= 0.35 && rs4h != null && rs4h >= 1.5 && rsAccel != null && rsAccel >= 0.5 && clv >= 0.60 && volRatio15m != null && volRatio15m >= 1.5 && chg24 >= -5 && chg24 <= 15;
    trig.B2_PRE_BREAK_IGN = hi24p > 0 && c >= 0.96 * hi24p && c <= 1.03 * hi24p && atrRatio4v24 != null && atrRatio4v24 >= 1.05 && rs1h != null && rs1h >= 0.5 && clv >= 0.55 && chg24 >= -3 && chg24 <= 15;
    const wB3 = weightedAvailable([
      [0.30, bbPct7d != null ? 1 - ramp(bbPct7d, 0.05, 0.65) : null],
      [0.30, rsAccel != null ? ramp(rsAccel, -0.5, 3.0) : null],
      [0.20, hi24p > 0 ? ramp(c / hi24p, 0.88, 1.00) : null],
      [0.20, volRatio15m != null ? ramp(volRatio15m, 0.7, 3.0) : null],
    ]);
    const extPenB = chg24 > 20 ? clamp((chg24 - 20) * 1.0, 0, 20) : 0;
    const scB3 = wB3.cov >= 0.70 && wB3.score != null ? clamp(wB3.score - extPenB, 0, 100) : null;
    scoreOf.B1_RS_ACCEL_COIL = scB3;
    scoreOf.B2_PRE_BREAK_IGN = scB3;
    scoreOf.B3_COIL_SCORE = scB3;
    scoreOf.EARLY_B3 = scB3;
    trig.EARLY_B3 = scB3 != null && scB3 >= 60;
    trig.B3_COIL_SCORE = scB3 != null && scB3 >= 72 && clv >= 0.55 && chg24 <= 18;

    // Family C: Causal Accumulation / Absorption, Rising Demand, OI / Funding / Crowding & Same-Venue Flow
    trig.C1_ABSORB_DEMAND = (
      ((ret4h != null && atr4hPct != null && ret4h <= -1.5 * atr4hPct) || posIn24 <= 0.40) &&
      chg24 >= -25 && chg24 <= 5 &&
      rImb15m != null && rImb15m >= 10 &&
      rImbDelta != null && rImbDelta >= 3 &&
      clv >= 0.60 &&
      volRatio15m != null && volRatio15m >= 1.3
    );
    trig.C2_CROWD_FUND_OI = (
      oiChg4h != null && oiChg1h != null && fund8hEq != null &&
      fund8hEq <= 0 && ret1h != null && ret1h > 0 && chg24 <= 15 &&
      ((oiChg4h <= -2.0 && oiChg1h >= -0.5) || (oiChg4h >= 1.0 && oiChg4h <= 10.0 && (retailPct == null || retailPct < 58)))
    );
    const oiStructScore = oiChg4h != null
      ? (oiChg4h <= -1 ? ramp(-oiChg4h, 1, 6) : oiChg4h <= 10 ? 0.5 + 0.5 * ramp(oiChg4h, 0, 6) : Math.max(0, 1 - (oiChg4h - 10) / 15))
      : null;
    const whVsRet = whaleRatio != null && retailPct != null ? ramp(whaleRatio - retailPct / 50, -0.4, 0.8) : null;
    const wC3 = weightedAvailable([
      [0.30, rImb1h != null ? ramp(rImb1h, -5, 25) : null],
      [0.20, ramp(clv, 0.2, 0.85)],
      [0.25, fund8hEq != null ? 1 - ramp(fund8hEq, -0.0012, 0.0003) : null],
      [0.15, oiStructScore],
      [0.10, whVsRet],
    ]);
    const scC3 = wC3.cov >= 0.60 ? wC3.score : null;
    scoreOf.C1_ABSORB_DEMAND = scC3;
    scoreOf.C2_CROWD_FUND_OI = scC3;
    scoreOf.C3_FLOW_CROWD_SCORE = scC3;
    scoreOf.EARLY_C3 = scC3;
    trig.EARLY_C3 = scC3 != null && scC3 >= 60 && wC3.cov >= 0.60;
    trig.C3_FLOW_CROWD_SCORE = scC3 != null && scC3 >= 70 && wC3.cov >= 0.60 && rImb1h != null && rImb1h >= 3;

    // Family D: Reclaim / Pullback Continuation Following Existing Trend (Distinct From Chasing Pumps)
    const reclaimCross = (kl[k - 1][4] <= vwap24Prev || kl[k - 1][4] <= ema16[k - 1]) && (c > vwap24 || c > ema16[k]);
    trig.D1_TREND_PB_RECLAIM = (
      k >= 192 && ema32[k] > ema96[k] && ret48h != null && ret48h >= 4.0 &&
      ddFrom24High >= 2.0 && ddFrom24High <= 10.0 &&
      distVwap24Atr != null && Math.abs(distVwap24Atr) <= 1.5 &&
      reclaimCross && ret15m != null && ret15m > 0 && clv >= 0.60 &&
      z48h != null && z48h < 2.0 && chg24 < 25
    );
    let priorLow6h = Infinity, sweptLow6h = false;
    if (k >= 27) {
      for (let i = k - 26; i <= k - 3; i++) if (kl[i][3] < priorLow6h) priorLow6h = kl[i][3];
      for (let i = k - 2; i <= k; i++) if (kl[i][3] < priorLow6h) sweptLow6h = true;
    }
    trig.D2_FAILED_BD_RECLAIM = (
      k >= 288 && ret72h != null && ret72h > 0 && c > ema192[k] &&
      sweptLow6h && c > priorLow6h && clv >= 0.60 && chg24 < 25
    );
    const wD3 = weightedAvailable([
      [0.30, ret48h != null ? ramp(ret48h, 0, 18) * (ema32[k] > ema96[k] ? 1 : 0.4) : null],
      [0.25, ddFrom24High <= 12 ? 1 - Math.abs(ddFrom24High - 5) / 7 : 0],
      [0.25, (reclaimCross ? 0.5 : 0.1) + 0.5 * ramp(clv, 0.3, 0.9)],
      [0.20, weightedAvailable([
        [0.5, z48h != null ? 1 - ramp(z48h, 0.5, 2.5) : null],
        [0.5, fund8hEq != null ? 1 - ramp(fund8hEq, -0.0005, 0.0003) : null],
      ]).score != null ? weightedAvailable([
        [0.5, z48h != null ? 1 - ramp(z48h, 0.5, 2.5) : null],
        [0.5, fund8hEq != null ? 1 - ramp(fund8hEq, -0.0005, 0.0003) : null],
      ]).score / 100 : null],
    ]);
    const scD3 = k >= 192 && wD3.cov >= 0.70 ? wD3.score : null;
    scoreOf.D1_TREND_PB_RECLAIM = scD3;
    scoreOf.D2_FAILED_BD_RECLAIM = scD3;
    scoreOf.D3_PULLBACK_SCORE = scD3;
    scoreOf.EARLY_D3 = scD3;
    trig.EARLY_D3 = scD3 != null && scD3 >= 60;
    trig.D3_PULLBACK_SCORE = scD3 != null && scD3 >= 70 && chg24 < 25 && z48h != null && z48h < 2.0;

    // Periodic calibration sample of ALL 5 continuous scores (unbiased across FULL_ELIG!)
    if (barOpenTs % HOUR === 0 && rngCal() < 0.04) {
      const lbl = getLabel(k, execTs);
      if (lbl) {
        const tr = getTrades(k, execTs).t48;
        scoreSampleStream.write(`${JSON.stringify({
          sym, execTs, split: sp48, isHighVol, isAlpha, qv24: Math.round(qv24),
          sA3: r2(scA3), sA4: r2(scA4), sB3: r2(scB3), sC3: r2(scC3), covC3: r2(wC3.cov), sD3: r2(scD3),
          opp12: lbl.opp12_7_24h, opp8: lbl.opp8_5_8h, oppSust: lbl.oppSust24,
          exBtc24: lbl.exBtc24h, net48: tr.censored ? null : r3(tr.netPnlPct),
        })}\n`);
      }
    }

    // Emit deduped signal events across arms
    for (const arm of ARMS) {
      if (!trig[arm]) continue;
      armCountsRaw[arm]++;
      if (barOpenTs - lastArmTs[arm] < DEDUP_MS) continue;
      lastArmTs[arm] = barOpenTs;
      armCountsDedup[arm]++;

      const lbl = getLabel(k, execTs);
      const { t48, t24, t2x } = getTrades(k, execTs);
      if (t48.censored) armCensored[arm]++;

      // Peer excess at nearest UTC hour
      const hrTs = Math.floor(barOpenTs / HOUR) * HOUR;
      const pmA = peerMedAll.get(hrTs);
      const pmL = isAlpha ? peerMedLowMid.get(hrTs) : null;
      const ev = {
        arm, sym, execTs, barOpenTs, split: sp48,
        isHighVol, isAlpha, inLiveTop18, inBinTop18,
        qv24: Math.round(qv24),
        chg24: r2(chg24),
        fund8hEqBps: fund8hEq != null ? r2(fund8hEq * 10_000) : null,
        oiChg4h: oiChg4h != null ? r2(oiChg4h) : null,
        rImb1h: rImb1h != null ? r2(rImb1h) : null,
        bbPct7d: bbPct7d != null ? r2(bbPct7d) : null,
        flPct: flPct != null ? r2(flPct) : null,
        upBrPct: upBrPct != null ? r2(upBrPct) : null,
        btcRet4h: btcRet4h != null ? r2(btcRet4h) : null,
        score: scoreOf[arm] != null ? r2(scoreOf[arm]) : null,
        covC3: arm.includes('C3') ? r2(wC3.cov) : null,
        labels: lbl ? {
          ePx: lbl.ePx, opp8: lbl.opp8_5_8h, opp12: lbl.opp12_7_24h, opp15: lbl.opp15_8_48h, oppSust: lbl.oppSust24,
          mfe24: lbl.mfe24Pct, maeBP24: lbl.maeBeforePeak24Pct,
          ret1h: lbl.ret1h, ret4h: lbl.ret4h, ret12h: lbl.ret12h, ret24h: lbl.ret24h,
          exBtc1h: lbl.exBtc1h, exBtc4h: lbl.exBtc4h, exBtc12h: lbl.exBtc12h, exBtc24h: lbl.exBtc24h,
          exPeer1h: lbl.ret1h != null && pmA?.[0] != null ? r3(lbl.ret1h - pmA[0]) : null,
          exPeer4h: lbl.ret4h != null && pmA?.[1] != null ? r3(lbl.ret4h - pmA[1]) : null,
          exPeer12h: lbl.ret12h != null && pmA?.[2] != null ? r3(lbl.ret12h - pmA[2]) : null,
          exPeer24h: lbl.ret24h != null && pmA?.[3] != null ? r3(lbl.ret24h - pmA[3]) : null,
          exTierPeer24h: lbl.ret24h != null && pmL?.[3] != null ? r3(lbl.ret24h - pmL[3]) : null,
        } : null,
        t48: t48.censored ? { censored: true, censorReason: t48.censorReason } : {
          censored: false, exitTs: t48.exitTs, exitReason: t48.exitReason, exitPx: t48.exitPx,
          pricePnlPct: t48.pricePnlPct, fundPnlPct: t48.fundPnlPct, feePnlPct: t48.feePnlPct, netPnlPct: t48.netPnlPct,
          mfePct: t48.mfePct, maePct: t48.maePct, holdMin: t48.holdMinActual,
        },
        t24: t24.censored ? { censored: true } : { censored: false, exitTs: t24.exitTs, exitReason: t24.exitReason, netPnlPct: t24.netPnlPct },
        t2x: t2x.censored ? { censored: true } : { censored: false, exitTs: t2x.exitTs, exitReason: t2x.exitReason, pricePnlPct: t2x.pricePnlPct, fundPnlPct: t2x.fundPnlPct, feePnlPct: t2x.feePnlPct, netPnlPct: t2x.netPnlPct },
      };
      evStream.write(`${JSON.stringify(ev)}\n`);
    }
  }

  if (ci < 3 || (ci + 1) % 15 === 0 || ci === validSyms.length - 1) {
    console.log(`  [${ci + 1}/${validSyms.length}] ${sym} (${((Date.now() - t2) / 1000).toFixed(1)}s) | V0_T18=${armCountsDedup.V0_NATIVE_TOP18} A3=${armCountsDedup.A3_SMOOTH_15M} B3=${armCountsDedup.B3_COIL_SCORE} C3=${armCountsDedup.C3_FLOW_CROWD_SCORE} D3=${armCountsDedup.D3_PULLBACK_SCORE}`);
  }
}

await Promise.all([
  new Promise((r) => { evFile.on('finish', r); evGz.end(); }),
  new Promise((r) => { epFile.on('finish', r); epGz.end(); }),
  new Promise((r) => { scoreFile.on('finish', r); scoreGz.end(); }),
]);

const fmtCohort = (b) => ({
  n: b.n,
  opp8RatePct: b.n ? r2((b.opp8 / b.n) * 100) : null,
  opp12RatePct: b.n ? r2((b.opp12 / b.n) * 100) : null,
  opp15RatePct: b.n ? r2((b.opp15 / b.n) * 100) : null,
  oppSust24RatePct: b.n ? r2((b.oppSust / b.n) * 100) : null,
  avgRet1h: b.ret1.length ? r3(mean(b.ret1)) : null,
  avgRet4h: b.ret4.length ? r3(mean(b.ret4)) : null,
  avgRet12h: b.ret12.length ? r3(mean(b.ret12)) : null,
  avgRet24h: b.ret24.length ? r3(mean(b.ret24)) : null,
  avgExBtc24h: b.exBtc24.length ? r3(mean(b.exBtc24)) : null,
  avgNet48h: b.net48.length ? r3(mean(b.net48)) : null,
});

const meta = {
  generatedAtUtc: new Date().toISOString(),
  elapsedSec: r2((Date.now() - tStart) / 1000),
  coinsLoaded: validSyms.length,
  coinMetaCount: coinMeta.length,
  youngCoinsUnder30d: coinMeta.filter((c) => c.bars15m < 2880).map((c) => c.sym),
  waterfall18m: wf18m,
  oppEpisodeCounts,
  cohortBaseStats: {
    FULL_ELIG: fmtCohort(cohortBaseStats.FULL_ELIG),
    HIGH_VOL_BROAD: fmtCohort(cohortBaseStats.HIGH_VOL_BROAD),
    ALPHA_LOW_MID: fmtCohort(cohortBaseStats.ALPHA_LOW_MID),
  },
  armCountsRaw,
  armCountsDedup,
  armCensored,
  priorMiningDisclosure: '18M archive previously mined in repo phases 156-212 -> DIAGNOSTIC, NOT a fresh holdout.',
};
await fs.writeFile(path.join(OUT, '02_18m_collection_meta.json'), JSON.stringify(meta, null, 2));
console.log('DONE 02_run_18m_long_lab:', JSON.stringify({ elapsedSec: meta.elapsedSec, oppEpisodeCounts, armCountsDedup, armCensored, cohortBaseStats: meta.cohortBaseStats }, null, 2));
