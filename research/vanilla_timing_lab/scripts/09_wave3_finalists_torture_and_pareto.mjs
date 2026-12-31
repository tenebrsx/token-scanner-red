/**
 * 09_wave3_finalists_torture_and_pareto.mjs — Deep Finalist Verification, Incremental Real-Flow Proof,
 * Latency Curve (-60m/-30m/+0m/+1m/+2m/+5m/+15m/+60m), Parameter Plateau, 5d Episode Clustering,
 * Matched-Risk/Frequency, 2x Stress, EX-TOP-10, EX-TOP-5%, 20% Missed Fills, Bootstrap & DSR
 * on the 18M Real-OI + Real-1m-Taker Dataset (184 coins, strictly causal!).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const RESULTS = path.join(LAB, 'results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');

const M1 = 60_000, M15 = 15 * M1, HOUR = 3_600_000, DAY = 86_400_000;
const D0 = Date.UTC(2025, 6, 1), D1 = Date.UTC(2026, 11, 25);
const N_DAYS = Math.floor((D1 - D0) / DAY) + 1;
const SPLIT_TRAIN_END = Date.UTC(2026, 2, 30);
const SPLIT_DEV_START = Date.UTC(2026, 3, 1);
const SPLIT_DEV_END = Date.UTC(2026, 6, 30);
const SPLIT_HOLD_START = Date.UTC(2026, 7, 1);
const splitOf = (ts) => (ts < SPLIT_TRAIN_END ? 'TRAIN' : ts >= SPLIT_DEV_START && ts < SPLIT_DEV_END ? 'DEV' : ts >= SPLIT_HOLD_START ? 'HOLDOUT_INT' : 'PURGE');
const ymOf = (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const liqTier = (qv24) => (qv24 < 20e6 ? 'LOW_5_20M' : qv24 < 100e6 ? 'MID_20_100M' : 'HIGH_100M+');

const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025', 'chunks_1m', 'gz'],
  ['token_scanner_2026_h1', 'metrics_h1', 'chunks_1m', 'gz'],
  ['token_scanner_90d_oos', 'metrics90d', 'chunks_1m', 'json'],
  ['token_scanner_90d', 'metrics90d', 'chunks_v2', 'json'],
];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((ac, x) => ac + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((ac, x) => ac + ((x - m) / s) ** 4, 0) / a.length : 3; };
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))]; };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(2)));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(3)));

function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
function dsr(dailyRets, nTrials) {
  const T = dailyRets.length, s = std(dailyRets);
  if (T < 30 || !(s > 0)) return 0;
  const srD = mean(dailyRets) / s, sk = skew(dailyRets), ku = kurt(dailyRets), g = 0.5772156649;
  const z = (n) => Math.max(0, Math.sqrt(2 * Math.log(n)) - (Math.log(Math.log(n)) + Math.log(4 * Math.PI)) / (2 * Math.sqrt(2 * Math.log(n))));
  const eMax = ((1 - g) * z(Math.max(2, nTrials)) + g * z(Math.max(2, nTrials) * Math.E)) / Math.sqrt(T);
  return r2(normCdf((srD - eMax) * Math.sqrt(T - 1) / Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100);
}
let rng = 9092026;
const rnd = () => { rng = (rng * 1664525 + 1013904223) >>> 0; return rng / 4294967296; };
function blockBoot(a, b, B = 5000, blockLen = 14) {
  const n = Math.min(a.length, b.length), nBlk = Math.ceil(n / blockLen);
  let wEq = 0, wSr = 0;
  for (let i = 0; i < B; i++) {
    let sa = 0, sa2 = 0, sb = 0, sb2 = 0, la = 0, lb = 0, cnt = 0;
    for (let blk = 0; blk < nBlk; blk++) {
      const st = Math.floor(rnd() * Math.max(1, n - blockLen + 1));
      for (let j = 0; j < blockLen && cnt < n; j++, cnt++) {
        const ra = a[st + j], rb = b[st + j];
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
  return { pEq: r2((wEq / B) * 100), pSr: r2((wSr / B) * 100) };
}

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
function lastFund(fl, ts) {
  let lo = 0, hi = fl.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (fl[m].t <= ts) lo = m + 1; else hi = m; }
  const idx = lo - 1;
  return { rate: idx >= 0 ? fl[idx].r : 0, prevRate: idx >= 1 ? fl[idx - 1].r : (idx >= 0 ? fl[idx].r : 0), nextTs: lo < fl.length ? fl[lo].t : 0 };
}
function buildEq1h(kl, k, nH = 60) {
  const st = k - nH * 4 + 1; if (st < 0) return null;
  const out = new Array(nH);
  for (let h = 0; h < nH; h++) {
    const i0 = st + h * 4;
    let hi = kl[i0][2], lo = kl[i0][3], v = 0;
    for (let j = 0; j < 4; j++) { const b = kl[i0 + j]; if (b[2] > hi) hi = b[2]; if (b[3] < lo) lo = b[3]; v += b[5] || 0; }
    out[h] = { time: kl[i0][0], open: kl[i0][1], high: hi, low: lo, close: kl[i0 + 3][4], volume: v };
  }
  return out;
}

const DELAY_OFFSETS = [-60, -30, 0, 1, 2, 5, 15, 60]; // -60/-30 = ex-post theoretical bound ONLY!
const MARKOUTS = [1, 5, 15, 60, 240, 480, 1440, 2880];

function sim1mExact(execTs, dir, m1Map, px15, kl, k, fp, holdMin, slFrac, tpFrac = 0, rtFee = 0.40, slOvershoot = 0.02, offsetMin = 0) {
  const sTs = execTs + offsetMin * M1;
  const b0 = m1Map.get(sTs);
  if (!b0 || !(b0[0] > 0)) return null; // strict 1m only for exact parity!
  const ePx = b0[0];
  const isL = dir > 0;
  const stopPx = isL ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tpPx = tpFrac > 0 ? (isL ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let exitPx = null, exitTs = sTs, reason = 'TIME', cnt1m = 0, exitM = -1;
  for (let m = 0; m < holdMin; m++) {
    const b = m1Map.get(sTs + m * M1);
    if (!b) continue;
    cnt1m++;
    const [o, h, l, c] = b;
    if (isL ? l <= stopPx : h >= stopPx) { exitPx = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 1 - slOvershoot : 1 + slOvershoot); reason = 'SL'; exitTs = sTs + (m + 1) * M1; exitM = m; break; }
    if (tpPx > 0 && (isL ? h >= tpPx : l <= tpPx)) { exitPx = tpPx; reason = 'TP'; exitTs = sTs + (m + 1) * M1; exitM = m; break; }
    if (m === holdMin - 1) { exitPx = c; exitTs = sTs + (m + 1) * M1; exitM = m; }
  }
  const expectedM = reason === 'TIME' ? holdMin : (exitM + 1);
  if (exitPx === null || cnt1m < Math.max(1, expectedM * 0.75)) return null;
  const gross = ((isL ? exitPx - ePx : ePx - exitPx) / ePx) * 100;
  const fund = (isL ? -1 : 1) * fundSumStrict(fp, sTs, exitTs) * 100;
  return { netPct: r3(gross + fund - rtFee), exitTs, reason, ePx, cnt1m };
}

function getMarkouts1m(execTs, dir, m1Map, px15) {
  const b0 = m1Map.get(execTs);
  if (!b0 || !(b0[0] > 0)) return null;
  const ePx = b0[0], isL = dir > 0, out = {};
  for (const hm of MARKOUTS) {
    const t = execTs + hm * M1;
    const bm = m1Map.get(t);
    const px = bm?.[0] || px15.get(Math.floor(t / M15) * M15) || 0;
    out[hm] = px > 0 ? r3(((isL ? px - ePx : ePx - px) / ePx) * 100) : null;
  }
  return out;
}

const ARMS = [
  // Exact Controls (1h cadence vs 15m!)
  'F0_CTRL_SL_1H', 'F0_CTRL_CAP_1H', 'F0_CTRL_SS_1H', 'F0_CTRL_A15_SL', 'F0_CTRL_A15_SS',
  'F0_EQ1H_SL_15M', 'F0_EQ1H_CAP_15M', 'F0_EQ1H_SS_15M', 'F0_EQ1H_SS_INVL_15M',
  'F0_RAND_L', 'F0_RAND_S',
  // LONG Evolution (DIP_ABS_FRNEG family + ablations + neighbor plateau!)
  'F_DIP_NO_TBP',         // ablation: chg24<=-8, ret4b<=-2ATR, clv>=0.65, fr<0 (NO real taker flow!)
  'F_DIP_FRNEG',          // + rImb1>=15 (tests true incremental value of real taker flow!)
  'F_DIP_FRNEG_FL25',     // + flPct>=25%
  'F_DIP_FRNEG_FL25_OIF', // + oiChg4<=-2%
  'F_DIP_FRNEG_OIFLUSH',  // F_DIP_FRNEG + oiChg4<=-3% (no fl gate)
  'F_DIP_FRNEG_DR0',      // F_DIP_FRNEG + dRet24 < 0
  'F_DIP_FRNEG_IMB10',    // plateau
  'F_DIP_FRNEG_IMB20',    // plateau
  'F_DIP_FRNEG_ATR15',    // plateau
  'F_DIP_FRNEG_ATR25',    // plateau
  'F_EQ1H_CAP_DR0',       // CAP 1h-eq @ 15m + dRet24 < 0
  'F_EQ1H_CAP_FL25',      // CAP 1h-eq @ 15m + flPct >= 25%
  'F_EVOLVED_LONG_UNION', // F_DIP_FRNEG + F0_EQ1H_CAP_15M (unified long!)
  // SHORT Evolution (failed continuation + bear weather, 96h SL25/TP20!)
  'F_S_FHI_BEAR_48H',
  'F_S_FHI_BEAR_CH7_96H',
  'F_S_FHI_BEAR_CH7_INV',
];
const evsByArm = Object.fromEntries(ARMS.map((a) => [a, []]));

// Pass 1: BTC + breadth
const t0 = Date.now();
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) { if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); } }
const syms = [...sSet].sort();
const chunkIndex = new Map();
for (const [v, , chDir, kind] of VAULTS) {
  let subs = []; try { subs = (await fs.readdir(path.join(CACHE, v, chDir))).sort(); } catch { continue; }
  for (const sub of subs) {
    let files = []; try { files = await fs.readdir(path.join(CACHE, v, chDir, sub)); } catch { continue; }
    for (const f of files) { const sym = f.replace(/\.json(\.gz)?$/, ''); if (!sSet.has(sym)) continue; if (!chunkIndex.has(sym)) chunkIndex.set(sym, []); chunkIndex.get(sym).push({ fp: path.join(CACHE, v, chDir, sub, f), isGz: kind === 'gz' || f.endsWith('.gz') }); }
  }
}
const btcRaw = []; for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m/BTCUSDT.json')); if (Array.isArray(k)) btcRaw.push(...k); }
const btc15 = dedupeSort15m(btcRaw);
const btcPx = new Map(btc15.map((r) => [r[0], r[4]]));
const brMap = new Map(), validSyms = [];
for (const sym of syms) {
  if (sym === 'BTCUSDT') continue;
  const kArr = []; let oiCnt = 0;
  for (const [v, ms] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)); if (Array.isArray(k)) kArr.push(...k); const m = await readJson(path.join(CACHE, v, ms, `${sym}.json`)); if (m?.oi1h) oiCnt += Object.keys(m.oi1h).length; }
  if (kArr.length < 2000 || oiCnt < 500) continue;
  validSyms.push(sym);
  const kl = dedupeSort15m(kArr), px = new Map(kl.map((r) => [r[0], r[4]]));
  for (let i = 96; i < kl.length; i++) {
    const ts = kl[i][0]; if (ts < D0 || ts > D1) continue;
    const p24 = px.get(ts - DAY); if (!(p24 > 0)) continue;
    const ch = ((kl[i][4] - p24) / p24) * 100;
    let b = brMap.get(ts); if (!b) { b = { n: 0, up: 0, fl: 0 }; brMap.set(ts, b); }
    b.n++; if (ch > 0) b.up++; if (ch <= -8) b.fl++;
  }
}
const mobAll = JSON.parse(await fs.readFile(path.join(RESULTS, '01_mobility_episodes.json'), 'utf8'));
const mobUpBySym = new Map(), mobDnBySym = new Map();
for (const ep of mobAll.ups8) { if (!mobUpBySym.has(ep.sym)) mobUpBySym.set(ep.sym, []); mobUpBySym.get(ep.sym).push(ep); }
for (const ep of mobAll.dns8) { if (!mobDnBySym.has(ep.sym)) mobDnBySym.set(ep.sym, []); mobDnBySym.get(ep.sym).push(ep); }

async function loadCoin1m(sym, kl15, idx15) {
  const m1Map = new Map(), tbArr = new Float64Array(kl15.length), vArr = new Float64Array(kl15.length);
  for (const { fp, isGz } of (chunkIndex.get(sym) || [])) {
    const arr = isGz ? await readGzJson(fp) : await readJson(fp);
    if (!Array.isArray(arr)) continue;
    for (const r of arr) {
      const ts = +r[0]; if (!(ts > 0 && +r[4] > 0) || m1Map.has(ts)) continue;
      m1Map.set(ts, [+r[1], +r[2], +r[3], +r[4]]);
      const idx = idx15.get(Math.floor(ts / M15) * M15);
      if (idx !== undefined) { tbArr[idx] += (+r[6] || 0); vArr[idx] += (+r[5] || 0); }
    }
  }
  return { m1Map, tbArr, vArr };
}

console.log(`Pass 1 ready (${((Date.now() - t0) / 1000).toFixed(1)}s). Running Wave 3 finalist torture on ${validSyms.length} coins...`);
const t1 = Date.now();
const latencyTracks = { F_DIP_FRNEG: {}, F_DIP_FRNEG_FL25: {}, F0_EQ1H_CAP_15M: {}, F0_CTRL_A15_SS: {} };
for (const k of Object.keys(latencyTracks)) for (const o of DELAY_OFFSETS) latencyTracks[k][o] = [];

for (let ci = 0; ci < validSyms.length; ci++) {
  const sym = validSyms[ci];
  const kArr = [], oi = {}, wh = {}, rt = {};
  for (const [v, ms] of VAULTS) {
    const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]);
    if (Array.isArray(k)) kArr.push(...k);
    if (m?.oi1h) Object.assign(oi, m.oi1h);
    if (m?.whale1h) Object.assign(wh, m.whale1h);
    if (m?.retail1h) Object.assign(rt, m.retail1h);
  }
  const kl = dedupeSort15m(kArr), px15 = new Map(kl.map((r) => [r[0], r[4]])), idx15 = new Map(kl.map((r, i) => [r[0], i]));
  const qvP = new Float64Array(kl.length + 1), atrArr = new Float64Array(kl.length), trArr = new Float64Array(kl.length);
  let trSum = 0;
  for (let i = 0; i < kl.length; i++) {
    qvP[i + 1] = qvP[i] + kl[i][6];
    const tr = i === 0 ? kl[i][2] - kl[i][3] : Math.max(kl[i][2] - kl[i][3], Math.abs(kl[i][2] - kl[i - 1][4]), Math.abs(kl[i][3] - kl[i - 1][4]));
    trArr[i] = tr; trSum += tr; if (i >= 14) trSum -= trArr[i - 14]; atrArr[i] = i >= 13 ? trSum / 14 : tr;
  }
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`))), fp = buildFundPrefix(fl);
  const { m1Map, tbArr, vArr } = await loadCoin1m(sym, kl, idx15);
  const mobUps = mobUpBySym.get(sym) || [], mobDns = mobDnBySym.get(sym) || [];
  const last = {};

  const record = (id, k, dir, cdH, holdMin, slFrac, tpFrac, qv24, chg24, btc24, flPct, frBps) => {
    const ts = kl[k][0];
    if (last[id] !== undefined && ts - last[id] < cdH * HOUR) return;
    const execTs = ts + M15;
    const res = sim1mExact(execTs, dir, m1Map, px15, kl, k, fp, holdMin, slFrac, tpFrac, 0.40, 0.02, 0);
    if (!res) return;
    const mks = getMarkouts1m(execTs, dir, m1Map, px15);
    last[id] = ts;
    let lag = null, spent = null, cap50 = 0;
    const eps = dir > 0 ? mobUps : mobDns;
    for (const ep of eps) {
      if (execTs >= ep.t0 - 2 * HOUR && execTs <= ep.t0 + 12 * HOUR) {
        lag = (execTs - ep.t0) / M1;
        const tm = dir > 0 ? ep.peakPx - ep.px0 : ep.px0 - ep.peakPx;
        const rm = dir > 0 ? ep.peakPx - res.ePx : res.ePx - ep.peakPx;
        if (tm > 0) { spent = (1 - rm / tm) * 100; if (rm / tm >= 0.5 && execTs <= ep.peakTs) cap50 = 1; }
        break;
      }
    }
    evsByArm[id].push({
      sym, dir, execTs, exitTs: res.exitTs, split: splitOf(ts), ym: ymOf(ts), tier: liqTier(qv24),
      qv24: Math.round(qv24), chg24: r2(chg24), btc24: r2(btc24), flPct: r2(flPct), frBps: r2(frBps),
      netPct: res.netPct, reason: res.reason, slFrac, holdMin, mks, lag, spent, cap50,
    });
    if (latencyTracks[id]) {
      for (const off of DELAY_OFFSETS) {
        const rr = sim1mExact(execTs, dir, m1Map, px15, kl, k, fp, holdMin, slFrac, tpFrac, 0.40, 0.02, off);
        if (rr) latencyTracks[id][off].push(rr.netPct);
      }
    }
  };

  for (let k = 240; k < kl.length - 400; k++) {
    const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
    const p24 = px15.get(ts - DAY); if (!(p24 > 0)) continue;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 96]; if (qv24 < 5e6) continue;
    const [, o, h, l, cl] = kl[k];
    const chg24 = ((cl - p24) / p24) * 100;
    const p48 = px15.get(ts - 2 * DAY) || 0;
    const chgPrev24 = p24 > 0 && p48 > 0 ? ((p24 - p48) / p48) * 100 : 0;
    const dRet24 = chg24 - chgPrev24;
    const p7d = px15.get(ts - 7 * DAY) || 0;
    const ch7 = p7d > 0 ? ((cl - p7d) / p7d) * 100 : 0;
    const atr = atrArr[k], atrPct = cl > 0 && atr > 0 ? (atr / cl) * 100 : 1.5;
    const ret4b = kl[k - 4][4] > 0 ? ((cl - kl[k - 4][4]) / kl[k - 4][4]) * 100 : 0;
    const clv = (h - l) > 1e-12 ? (cl - l) / (h - l) : 0.5;
    const { rate: fr, prevRate } = lastFund(fl, ts);
    const frBps = fr * 10000;
    const br = brMap.get(ts);
    const flPct = br && br.n >= 20 ? (br.fl / br.n) * 100 : 33.3;
    const grBrPct = br && br.n >= 20 ? (br.up / br.n) * 100 : 36.5;
    const b0 = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0;
    const btc24 = b0 > 0 && b24 > 0 ? ((b0 - b24) / b24) * 100 : 0;

    const mTs = Math.floor(ts / HOUR) * HOUR - HOUR; // strictly closed prior UTC 1h OI/whale/retail bar (available on all 4x15m bars!)
    const oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
    const oiChg4 = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : null;
    const rtVal = +rt[mTs], whVal = +wh[mTs];
    const retailPct = Number.isFinite(rtVal) && rtVal > 0 && rtVal < 100 ? rtVal : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50);
    const topRatio = Number.isFinite(whVal) && whVal > 0 ? whVal : 1.0;

    const rImb1 = vArr[k] > 0 ? ((2 * tbArr[k] - vArr[k]) / vArr[k]) * 100 : null;
    let bv4 = 0, v4 = 0; for (let j = k - 3; j <= k; j++) { bv4 += tbArr[j]; v4 += vArr[j]; }
    const rImb4 = v4 > 0 ? ((2 * bv4 - v4) / v4) * 100 : null;

    if (rnd() < 0.0008) {
      record('F0_RAND_L', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
      record('F0_RAND_S', k, -1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
    }

    // DIP_ABS_FRNEG family + ablation (NO_TBP) + neighbor plateau
    if (chg24 <= -8 && clv >= 0.65 && frBps < 0) {
      if (ret4b <= -2 * atrPct) {
        record('F_DIP_NO_TBP', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
        if (rImb1 !== null) {
          if (rImb1 >= 15) {
            record('F_DIP_FRNEG', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
            record('F_EVOLVED_LONG_UNION', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
            if (dRet24 < 0) record('F_DIP_FRNEG_DR0', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
            if (flPct >= 25) {
              record('F_DIP_FRNEG_FL25', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
              if (oiChg4 !== null && oiChg4 <= -2) record('F_DIP_FRNEG_FL25_OIF', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
            }
            if (oiChg4 !== null && oiChg4 <= -3) record('F_DIP_FRNEG_OIFLUSH', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
          }
          if (rImb1 >= 10) record('F_DIP_FRNEG_IMB10', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
          if (rImb1 >= 20) record('F_DIP_FRNEG_IMB20', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
        }
      }
      if (rImb1 !== null && rImb1 >= 15) {
        if (ret4b <= -1.5 * atrPct) record('F_DIP_FRNEG_ATR15', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
        if (ret4b <= -2.5 * atrPct) record('F_DIP_FRNEG_ATR25', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
      }
    }

    // SHORT failed high + bear weather
    let prior96Hi = -Infinity, hi16Last = -Infinity;
    for (let j = k - 112; j < k - 16; j++) if (kl[j][2] > prior96Hi) prior96Hi = kl[j][2];
    for (let j = k - 15; j <= k; j++) if (kl[j][2] > hi16Last) hi16Last = kl[j][2];
    if (rImb4 !== null && hi16Last >= prior96Hi && cl < prior96Hi && cl < o && clv <= 0.35 && btc24 <= 2 && grBrPct <= 40 && frBps >= 0) {
      record('F_S_FHI_BEAR_48H', k, -1, 6, 2880, 0.20, 0, qv24, chg24, btc24, flPct, frBps);
      if (ch7 <= 0) {
        record('F_S_FHI_BEAR_CH7_96H', k, -1, 6, 5760, 0.25, 0.20, qv24, chg24, btc24, flPct, frBps);
        record('F_S_FHI_BEAR_CH7_INV', k, 1, 6, 5760, 0.25, 0.20, qv24, chg24, btc24, flPct, frBps);
      }
    }

    // Vanilla native 15m Control A + EQ1H (@ 15m and @ 1h :00!)
    if (Math.abs(chg24) >= 8) {
      // Check 15m native SL/SS
      const s15 = new Array(60);
      for (let j = 0; j < 60; j++) { const b = kl[k - 59 + j]; s15[j] = { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] || 0 }; }
      const cvd15 = computeCandleCVDProxy(s15, 12).normalizedSlope;
      let peakOi = oi0; for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (v > peakOi) peakOi = v; }
      let l4H = -Infinity, pH = -Infinity;
      for (let j = k - 15; j <= k; j++) if (kl[j][2] > l4H) l4H = kl[j][2];
      for (let j = k - 47; j <= k - 16; j++) if (kl[j][2] > pH) pH = kl[j][2];
      const oiDiv = oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96;
      const ev15 = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
        candles: s15, fundingRate: fr, fundingVelocity: fr - prevRate,
        oiUsd: oi0 || 0, oiChangePct: oiChg4 ?? 0, oiDivergenceBearish: oiDiv,
        topTraderLongShortRatio: topRatio, retailLongRatioPct: retailPct,
        spotCvdSlope: cvd15, perpCvdSlope: cvd15, hasOnChainData: false,
        liqFlushDetected: chg24 <= -14 && (oiChg4 ?? 0) <= -8,
        btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: ts + M15,
      });
      if (ev15.state?.code === 'STRONG_LONG') record('F0_CTRL_A15_SL', k, 1, 4, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
      if (ev15.state?.code === 'STRONG_SHORT') record('F0_CTRL_A15_SS', k, -1, 4, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);

      // Check EQ1H
      const c1h = buildEq1h(kl, k, 60);
      if (c1h) {
        const closeTs = ts + M15;
        const is1hClose = (closeTs % HOUR) === 0;
        const cvdH = computeCandleCVDProxy(c1h, 12).normalizedSlope;
        const evH = evaluateToken({
          symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
          candles: c1h, fundingRate: fr, fundingVelocity: fr - prevRate,
          oiUsd: oi0 || 0, oiChangePct: oiChg4 ?? 0, oiDivergenceBearish: oiDiv,
          topTraderLongShortRatio: topRatio, retailLongRatioPct: retailPct,
          spotCvdSlope: cvdH, perpCvdSlope: cvdH, hasOnChainData: false,
          liqFlushDetected: chg24 <= -14 && (oiChg4 ?? 0) <= -8,
          btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: closeTs,
        });
        const codeH = evH.state?.code;
        if (codeH === 'STRONG_LONG') {
          if (is1hClose) record('F0_CTRL_SL_1H', k, 1, 4, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
          record('F0_EQ1H_SL_15M', k, 1, 4, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
        }
        if (codeH === 'CAPITULATION_FLIP') {
          if (is1hClose) record('F0_CTRL_CAP_1H', k, 1, 4, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
          record('F0_EQ1H_CAP_15M', k, 1, 4, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
          record('F_EVOLVED_LONG_UNION', k, 1, 6, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
          if (dRet24 < 0) record('F_EQ1H_CAP_DR0', k, 1, 4, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
          if (flPct >= 25) record('F_EQ1H_CAP_FL25', k, 1, 4, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
        }
        if (codeH === 'STRONG_SHORT') {
          if (is1hClose) record('F0_CTRL_SS_1H', k, -1, 4, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
          record('F0_EQ1H_SS_15M', k, -1, 4, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
          record('F0_EQ1H_SS_INVL_15M', k, 1, 4, 2880, 0.15, 0, qv24, chg24, btc24, flPct, frBps);
        }
      }
    }
  }
  if ((ci + 1) % 30 === 0 || ci + 1 === validSyms.length) console.log(`  ... ${ci + 1}/${validSyms.length} coins | ${((Date.now() - t1) / 1000).toFixed(1)}s`);
}

function simPort(evs, { mode = 'fixed_frac', slotFrac = 0.10, riskFrac = 0.015, extraRt = 0, extraSlSlip = 0, dropSyms = null, missProb = 0, seedVal = null } = {}) {
  const lr = seedVal !== null ? (() => { let s = seedVal; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })() : rnd;
  const sorted = [...evs].filter((e) => !dropSyms || !dropSyms.has(e.sym)).sort((a, b) => a.execTs - b.execTs || b.qv24 - a.qv24);
  let eq = 1000; const active = [], exec = [], dEq = new Float64Array(N_DAYS).fill(1000), symPnl = new Map();
  for (const e of sorted) {
    if (missProb > 0 && lr() < missProb) continue;
    active.sort((a, b) => a.exitTs - b.exitTs);
    while (active.length && active[0].exitTs <= e.execTs) {
      const d = active.shift(); eq += d.pnl;
      const di = clamp(Math.floor((d.exitTs - D0) / DAY), 0, N_DAYS - 1);
      for (let x = di; x < N_DAYS; x++) dEq[x] = eq;
    }
    if (active.length >= 10 || active.some((x) => x.sym === e.sym)) continue;
    const used = active.reduce((s, x) => s + x.nUsd, 0), avail = Math.max(0, eq - used);
    const nUsd = mode === 'matched_risk' ? Math.min(avail, (eq * riskFrac) / e.slFrac) : Math.min(avail, eq * slotFrac);
    if (nUsd < 10) continue;
    let np = e.netPct - extraRt; if (e.reason === 'SL') np -= extraSlSlip;
    const pnl = nUsd * (np / 100);
    active.push({ sym: e.sym, exitTs: e.exitTs, pnl, nUsd }); exec.push({ ...e, np, pnl });
    symPnl.set(e.sym, (symPnl.get(e.sym) || 0) + pnl);
  }
  while (active.length) {
    const d = active.shift(); eq += d.pnl;
    const di = clamp(Math.floor((d.exitTs - D0) / DAY), 0, N_DAYS - 1);
    for (let x = di; x < N_DAYS; x++) dEq[x] = eq;
  }
  const rs = exec.map((x) => x.np), wins = rs.filter((x) => x > 0);
  const gw = wins.reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((x) => x <= 0).reduce((a, b) => a + b, 0));
  let peak = 1000, dd = 0; const dR = [];
  for (let d = 0; d < N_DAYS; d++) { if (dEq[d] > peak) peak = dEq[d]; const cd = ((peak - dEq[d]) / peak) * 100; if (cd > dd) dd = cd; if (d > 0) dR.push((dEq[d] - dEq[d - 1]) / Math.max(1, dEq[d - 1])); }
  const sr = std(dR) > 0 ? (mean(dR) / std(dR)) * Math.sqrt(365) : 0;
  const top10 = new Set([...symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const totPos = [...symPnl.values()].filter((v) => v > 0).reduce((a, b) => a + b, 0);
  const top5Share = totPos > 0 ? r2(([...symPnl.values()].sort((a, b) => b - a).slice(0, 5).reduce((a, b) => a + Math.max(0, b), 0) / totPos) * 100) : 0;
  return { n: exec.length, eq: r2(eq), wr: exec.length ? r2((wins.length / exec.length) * 100) : 0, pf: r2(gl > 0 ? gw / gl : 99), avg: r3(mean(rs)), dd: r2(dd), sr: r2(sr), top10, top5Share, dR, exec };
}

function epCluster(evs) {
  const mp = new Map();
  for (const e of evs) { const k = Math.floor(e.execTs / (5 * DAY)); if (!mp.has(k)) mp.set(k, []); mp.get(k).push(e.netPct); }
  const ms = [...mp.values()].map(mean);
  const tEp = ms.length >= 5 && std(ms) > 0 ? mean(ms) / (std(ms) / Math.sqrt(ms.length)) : null;
  return { nEps: ms.length, epMean: r3(mean(ms)), epPosPct: ms.length ? r2((ms.filter((x) => x > 0).length / ms.length) * 100) : 0, tEp: r2(tEp) };
}

const regCnt = (await fs.readFile(path.join(LAB, 'experiment_registry.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).length;
const nTrials = Math.max(115, regCnt + ARMS.length);
const randL = simPort(evsByArm.F0_RAND_L), randS = simPort(evsByArm.F0_RAND_S);
const ctrlA15 = simPort(evsByArm.F0_CTRL_A15_SL);
const out = { generatedAt: new Date().toISOString(), nTrialsForDsr: nTrials, arms: {}, latencyCurves: {} };
const regLines = [];

for (const id of ARMS) {
  const evs = evsByArm[id];
  if (!evs.length) { out.arms[id] = { n: 0 }; continue; }
  const isL = evs[0].dir > 0;
  const p = simPort(evs), pRisk = simPort(evs, { mode: 'matched_risk', riskFrac: 0.015 });
  const ex10 = simPort(evs, { dropSyms: p.top10 });
  const s2x = simPort(evs, { extraRt: 0.40, extraSlSlip: 2.0 });
  const p012 = simPort(evs, { extraRt: -0.28, extraSlSlip: -2.0 });
  const miss = []; for (let sd = 1; sd <= 30; sd++) miss.push(simPort(evs, { missProb: 0.20, seedVal: sd * 131 + 17 }).eq);
  const lags = evs.map((x) => x.lag).filter((v) => v != null);
  const spents = evs.map((x) => x.spent).filter((v) => v != null);
  const totEp = isL ? mobAll.ups8.length : mobAll.dns8.length;
  const bySplit = Object.fromEntries(['TRAIN', 'DEV', 'HOLDOUT_INT'].map((sp) => {
    const sub = evs.filter((x) => x.split === sp);
    return [sp, { n: sub.length, avg: sub.length ? r3(mean(sub.map((x) => x.netPct))) : null, wr: sub.length ? r2((sub.filter((x) => x.netPct > 0).length / sub.length) * 100) : null }];
  }));
  const byEx5 = (() => {
    const s = p.exec.map((x) => x.np).sort((a, b) => a - b);
    if (s.length < 20) return null;
    return r3(mean(s.slice(0, s.length - Math.max(1, Math.floor(s.length * 0.05)))));
  })();
  const months = [...new Set(evs.map((x) => x.ym))].sort();
  const posMo = months.filter((m) => mean(evs.filter((x) => x.ym === m).map((x) => x.netPct)) > 0).length;
  const mkMean = (hm) => { const a = evs.map((x) => x.mks?.[hm]).filter((v) => v != null); return a.length ? r3(mean(a)) : null; };
  const summary = {
    id, dir: isL ? 'LONG' : 'SHORT', rawN: evs.length, syms: new Set(evs.map((x) => x.sym)).size,
    rawAvg: r3(mean(evs.map((x) => x.netPct))),
    markouts: { m5: mkMean(5), m15: mkMean(15), m60: mkMean(60), m240: mkMean(240), m480: mkMean(480), m1440: mkMean(1440), m2880: mkMean(2880) },
    port: { n: p.n, eq: p.eq, wr: p.wr, pf: p.pf, avg: p.avg, dd: p.dd, sr: p.sr, dsr: dsr(p.dR, nTrials), top5Share: p.top5Share },
    risk1R: { eq: pRisk.eq, dd: pRisk.dd, sr: pRisk.sr },
    stress: { p012Eq: p012.eq, s2xEq: s2x.eq, s2xSr: s2x.sr, ex10Eq: ex10.eq, ex10Sr: ex10.sr, exTop5Avg: byEx5, miss20MedEq: r2(med(miss)) },
    mob: { recallPct: r2((lags.length / Math.max(1, totEp)) * 100), early50Pct: r2((evs.reduce((s, x) => s + x.cap50, 0) / Math.max(1, totEp)) * 100), lagP50: r2(med(lags)), spentP50: r2(med(spents)) },
    epCluster: epCluster(evs),
    bootVsRand: blockBoot(p.dR, (isL ? randL : randS).dR, 3000, 14),
    bootVsCtrlA15: isL && id !== 'F0_CTRL_A15_SL' ? blockBoot(p.dR, ctrlA15.dR, 3000, 14) : null,
    bySplit, posMonths: `${posMo}/${months.length}`,
  };
  out.arms[id] = summary;
  regLines.push(JSON.stringify({ stage: '09_WAVE3_FINALISTS_1M_EXACT', ...summary, loggedAt: new Date().toISOString() }));
}

for (const [id, map] of Object.entries(latencyTracks)) {
  out.latencyCurves[id] = Object.fromEntries(DELAY_OFFSETS.map((o) => [o >= 0 ? `+${o}m` : `${o}m`, { n: map[o].length, avg: r3(mean(map[o])) }]));
}

await fs.writeFile(path.join(RESULTS, '09c_wave3_finalists_clean.json'), JSON.stringify(out, null, 2));
await fs.appendFile(path.join(LAB, 'experiment_registry.jsonl'), regLines.map((l) => l.replace('"09_WAVE3_FINALISTS_1M_EXACT"', '"09c_WAVE3_FINALISTS_CLEAN"').replace('"09b_WAVE3_FINALISTS_1M_FIXED"', '"09c_WAVE3_FINALISTS_CLEAN"')).join('\n') + '\n');

console.log(`\n=== 09c WAVE 3 FINALISTS CLEAN — EXACT 1M INTRABAR + FIXED mTs (DSR N=${nTrials} | ${((Date.now() - t0) / 1000).toFixed(1)}s) ===`);
console.log('ID                     | DIR   | rawN | PortEq/WR/PF/Avg/DD/SR/DSR | 2xStr | EX10 | EX5%T | nEp/tEp | lag50/spnt | P>Rand | TR/DEV/HO');
for (const id of ARMS) {
  const s = out.arms[id];
  if (!s.rawN) { console.log(`${id.padEnd(22)} | EMPTY`); continue; }
  const p = s.port, st = s.stress, sp = s.bySplit;
  console.log(`${id.padEnd(22)} | ${s.dir.padEnd(5)} | ${String(s.rawN).padStart(4)} | $${p.eq}/${p.wr}%/${p.pf}/${p.avg}/${p.dd}%/${p.sr}/${p.dsr}% | $${st.s2xEq} | $${st.ex10Eq} | ${st.exTop5Avg ?? '-'} | ${s.epCluster.nEps}/${s.epCluster.tEp} | ${s.mob.lagP50}/${s.mob.spentP50}% | ${s.bootVsRand.pSr}% | ${sp.TRAIN.avg}/${sp.DEV.avg}/${sp.HOLDOUT_INT.avg}`);
}
console.log('\n=== LATENCY CURVE (-60m/-30m EX-POST BOUND ONLY | +0m..+60m CAUSAL) ===');
console.log(JSON.stringify(out.latencyCurves, null, 2));
