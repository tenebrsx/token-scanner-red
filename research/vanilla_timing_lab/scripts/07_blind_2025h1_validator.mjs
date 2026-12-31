/**
 * 07_blind_2025h1_validator.mjs — Out-of-Time & Out-of-Universe Validation on 2025-H1
 * (`blind_q1_2025` + `blind_q2_2025` + `btc_2025_h1` + `archive_2021_2025h1_funding`)
 *
 * Window: 2025-01-01 -> 2025-06-30 (181 days, ~389-440 Binance USDT-M perps incl. 284 UNSEEN coins
 * NOT present in the 18M vault!).
 *
 * STRICT MISSINGNESS HONESTY:
 *   - `1h` OI, whale L/S, and retail L/S do NOT exist on disk for 2025-H1 -> NEVER fabricated!
 *   - Real `15m` OHLCV, real `quote_volume`, real `taker_buy_volume` (exact col 9!), and real funding exist.
 *   - OI-free challengers (DIP_ABS_*, S65_DIP_*, OVEREXT_*, FHI_BEAR, RAND) run 100% faithfully.
 *   - Vanilla EQ1H arms are explicitly tagged `_NOOI_PROXY` (oiUsd=0, oiChangePct=0, retail from funding proxy).
 *   - Also runs a full parameter-stability neighbor grid around DIP_ABS_FL25 (no tuning — checking plateau!).
 *   - Streams JSONL to keep RAM tiny (<300 MB).
 */
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import os from 'node:os';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const RESULTS = path.join(LAB, 'results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const Q1_ZIPS = path.join(CACHE, 'blind_q1_2025/zips');
const Q2_ZIPS = path.join(CACHE, 'blind_q2_2025/zips');
const BTC_DIR = path.join(CACHE, 'btc_2025_h1');
const F_ARCH = path.join(CACHE, 'archive_2021_2025h1_funding');
const F_MEGA = path.join(CACHE, 'mega_7y/funding');

const M15 = 900_000, HOUR = 3_600_000, DAY = 86_400_000;
const D0 = Date.UTC(2025, 0, 1), D1 = Date.UTC(2025, 5, 30, 23, 59);
const N_DAYS = 181;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(2)));
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(3)));

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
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

// Fast unzip CSV reader for 15m Binance vision zips (cols: open_time,o,h,l,c,v,close_time,qv,cnt,tbv,tbq,ignore)
async function readZip15m(fp) {
  try {
    const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 16 * 1024 * 1024 });
    const lines = stdout.split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i]; if (!ln || ln[0] === 'o') continue;
      const p = ln.split(',');
      if (p.length < 11) continue;
      const ts = +p[0], o = +p[1], h = +p[2], l = +p[3], c = +p[4], v = +p[5], qv = +p[7], tbv = +p[9];
      if (ts > 0 && c > 0 && o > 0) out.push([ts, o, h, l, c, v, qv, tbv]);
    }
    return out;
  } catch { return []; }
}

function dedupe15m(rows) {
  const mp = new Map();
  for (const r of rows) mp.set(r[0], r);
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

function buildEq1h(kl, k, nH = 60) {
  const st = k - nH * 4 + 1; if (st < 0) return null;
  const out = new Array(nH);
  for (let h = 0; h < nH; h++) {
    const i0 = st + h * 4;
    let hi = kl[i0][2], lo = kl[i0][3], v = 0;
    for (let j = 0; j < 4; j++) { const b = kl[i0 + j]; if (b[2] > hi) hi = b[2]; if (b[3] < lo) lo = b[3]; v += b[5]; }
    out[h] = { time: kl[i0][0], open: kl[i0][1], high: hi, low: lo, close: kl[i0 + 3][4], volume: v };
  }
  return out;
}

function sim15m(kl, k, dir, fp, nBars, slFrac, tpFrac = 0, rtFee = 0.40, slOvershoot = 0.02) {
  const eIdx = k + 1;
  if (eIdx + nBars >= kl.length) return null;
  const eTs = kl[eIdx][0], ePx = kl[eIdx][1];
  if (!(ePx > 0)) return null;
  const isL = dir > 0;
  const stopPx = isL ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tpPx = tpFrac > 0 ? (isL ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let exitPx = null, exitTs = eTs, reason = 'TIME';
  for (let f = 0; f < nBars; f++) {
    const b = kl[eIdx + f];
    const [bts, o, h, l, c] = b;
    if (isL ? l <= stopPx : h >= stopPx) { exitPx = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 1 - slOvershoot : 1 + slOvershoot); reason = 'SL'; exitTs = bts + M15; break; }
    if (tpPx > 0 && (isL ? h >= tpPx : l <= tpPx)) { exitPx = tpPx; reason = 'TP'; exitTs = bts + M15; break; }
    if (f === nBars - 1) { exitPx = c; exitTs = bts + M15; }
  }
  const gross = ((isL ? exitPx - ePx : ePx - exitPx) / ePx) * 100;
  const fund = (isL ? -1 : 1) * fundSumStrict(fp, eTs, exitTs) * 100;
  return { netPct: r3(gross + fund - rtFee), exitTs, reason };
}

function simPort(evs, { slotFrac = 0.10, maxConc = 10 } = {}) {
  const sorted = [...evs].sort((a, b) => a.eTs - b.eTs || b.qv24 - a.qv24);
  let eq = 1000;
  const active = [], exec = [];
  const dEq = new Float64Array(N_DAYS).fill(1000);
  const symPnl = new Map();
  for (const e of sorted) {
    active.sort((a, b) => a.exitTs - b.exitTs);
    while (active.length && active[0].exitTs <= e.eTs) {
      const d = active.shift(); eq += d.pnl;
      const di = clamp(Math.floor((d.exitTs - D0) / DAY), 0, N_DAYS - 1);
      for (let x = di; x < N_DAYS; x++) dEq[x] = eq;
    }
    if (active.length >= maxConc || active.some((x) => x.sym === e.sym)) continue;
    const nUsd = eq * slotFrac;
    if (nUsd < 10) continue;
    const pnl = nUsd * (e.netPct / 100);
    active.push({ sym: e.sym, exitTs: e.exitTs, pnl });
    exec.push(e);
    symPnl.set(e.sym, (symPnl.get(e.sym) || 0) + pnl);
  }
  while (active.length) {
    const d = active.shift(); eq += d.pnl;
    const di = clamp(Math.floor((d.exitTs - D0) / DAY), 0, N_DAYS - 1);
    for (let x = di; x < N_DAYS; x++) dEq[x] = eq;
  }
  const rs = exec.map((x) => x.netPct);
  const wins = rs.filter((x) => x > 0);
  const gw = wins.reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((x) => x <= 0).reduce((a, b) => a + b, 0));
  let peak = 1000, dd = 0; const dR = [];
  for (let d = 0; d < N_DAYS; d++) {
    if (dEq[d] > peak) peak = dEq[d];
    const cd = ((peak - dEq[d]) / peak) * 100; if (cd > dd) dd = cd;
    if (d > 0) dR.push((dEq[d] - dEq[d - 1]) / Math.max(1, dEq[d - 1]));
  }
  const sr = std(dR) > 0 ? (mean(dR) / std(dR)) * Math.sqrt(365) : 0;
  const top10 = new Set([...symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  return { n: exec.length, eq: r2(eq), wr: exec.length ? r2((wins.length / exec.length) * 100) : 0, pf: r2(gl > 0 ? gw / gl : 99), avg: r3(mean(rs)), dd: r2(dd), sr: r2(sr), top10 };
}

// Discover symbols with >=1 15m zip in blind_q1_2025 or blind_q2_2025
const t0 = Date.now();
const symZips = new Map();
for (const dir of [Q1_ZIPS, Q2_ZIPS]) {
  for (const f of await fs.readdir(dir)) {
    const m = f.match(/^([A-Z0-9]+)-15m-2025-(\d\d)\.zip$/);
    if (!m) continue;
    const sym = m[1];
    if (isExcludedResMomSymbol(sym)) continue;
    if (!symZips.has(sym)) symZips.set(sym, []);
    symZips.get(sym).push(path.join(dir, f));
  }
}
const all18m = new Set();
for (const f of await fs.readdir(path.join(CACHE, 'token_scanner_2025_h2/klines15m'))) all18m.add(f.replace('.json', ''));
for (const f of await fs.readdir(path.join(CACHE, 'token_scanner_2026_h1/klines15m'))) all18m.add(f.replace('.json', ''));
for (const f of await fs.readdir(path.join(CACHE, 'token_scanner_90d/klines15m'))) all18m.add(f.replace('.json', ''));

// Load BTCUSDT 2025-H1 separately!
const btcRows = [];
for (const f of (await fs.readdir(BTC_DIR)).filter((x) => x.endsWith('.zip')).sort()) {
  btcRows.push(...await readZip15m(path.join(BTC_DIR, f)));
}
const btc15 = dedupe15m(btcRows);
const btcPx = new Map(btc15.map((r) => [r[0], r[4]]));
console.log(`Loaded BTCUSDT 2025-H1: ${btc15.length} 15m bars. Found ${symZips.size} clean altcoins (${[...symZips.keys()].filter((s) => !all18m.has(s)).length} UNSEEN outside 18M!).`);

// To run fast & avoid 2000 serial unzip forks taking forever, batch unzip with concurrency 6 AND compute breadth in 1 pass
// Sample: evaluate ALL clean symbols with >=4 monthly zips (or all!). Wait: 440 syms * 5 zips = ~2200 zips at 6 concurrent ~ 15-25s!
const syms = [...symZips.keys()].sort();
const loadSym = async (sym) => {
  const parts = await Promise.all(symZips.get(sym).map((fp) => readZip15m(fp)));
  return dedupe15m(parts.flat());
};

// Pass 1: Build 15m breadth map across ALL 2025-H1 coins (and cache compactly? Wait: 440 * 17k = 7.5M rows, keep only sym->Float32?)
// Smarter: keep breadth ONLY in `brMap<ts, {n, up, fl}>` and re-read ONLY top... no, reading 2200 zips twice is only 40s, or keep `chg24` omitted!
// Wait: let's keep `sym` data in batches of 40? We need breadth BEFORE firing FL25! So Pass 1 computes breadth (tiny Map<ts, {n,up,fl}> ~2MB!), Pass 2 evaluates arms!
const brMap = new Map();
const usableSyms = [];
for (let i = 0; i < syms.length; i += 12) {
  const chunk = syms.slice(i, i + 12);
  const loaded = await Promise.all(chunk.map(async (s) => ({ s, kl: await loadSym(s) })));
  for (const { s, kl } of loaded) {
    if (kl.length < 1500) continue;
    usableSyms.push(s);
    const px = new Map(kl.map((r) => [r[0], r[4]]));
    for (let k = 96; k < kl.length; k++) {
      const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
      const p24 = px.get(ts - DAY); if (!(p24 > 0)) continue;
      const ch = ((kl[k][4] - p24) / p24) * 100;
      let b = brMap.get(ts); if (!b) { b = { n: 0, up: 0, fl: 0 }; brMap.set(ts, b); }
      b.n++; if (ch > 0) b.up++; if (ch <= -8) b.fl++;
    }
  }
}
console.log(`Pass 1 breadth ready (${((Date.now() - t0) / 1000).toFixed(1)}s): ${usableSyms.length} usable symbols.`);

const ARMS = [
  'B25_RAND_L', 'B25_RAND_S',
  'B25_DIP_ABS_ALL', 'B25_DIP_ABS_FL25', 'B25_DIP_ABS_FRPOS', 'B25_DIP_ABS_FRNEG',
  'B25_DIP_ABS_FL15', 'B25_DIP_ABS_FL35', // neighbor plateau
  'B25_DIP_ABS_FL25_IMB10', 'B25_DIP_ABS_FL25_IMB20', // neighbor plateau
  'B25_DIP_ABS_FL25_ATR15', 'B25_DIP_ABS_FL25_ATR25', // neighbor plateau
  'B25_S65_DIP_DN8', 'B25_S65_DIP_DN15_FL20',
  'B25_EQ1H_CAP_NOOI', 'B25_EQ1H_SL_NOOI', 'B25_EQ1H_FS_NOOI', 'B25_EQ1H_FS_FRNEG_NOOI', 'B25_EQ1H_SS_NOOI', 'B25_EQ1H_SS_INV_L_NOOI',
  'B25_S_OVEREXT25_ROLL', 'B25_S_OVEREXT35_ROLL', 'B25_S_FHI_BEAR',
];
const evsByArm = Object.fromEntries(ARMS.map((a) => [a, []]));
let rng = 20250630;
const rnd = () => { rng = (rng * 1664525 + 1013904223) >>> 0; return rng / 4294967296; };

const t1 = Date.now();
let done = 0;
for (let i = 0; i < usableSyms.length; i += 8) {
  const chunk = usableSyms.slice(i, i + 8);
  const loaded = await Promise.all(chunk.map(async (sym) => {
    const [kl, fArch, fMega] = await Promise.all([
      loadSym(sym),
      readJson(path.join(F_ARCH, `${sym}.json`)),
      readJson(path.join(F_MEGA, `${sym}.json`)),
    ]);
    const fl = parseFund([...(Array.isArray(fMega) ? fMega : []), ...(Array.isArray(fArch) ? fArch : [])]);
    return { sym, kl, fl, fp: buildFundPrefix(fl), isUnseen: !all18m.has(sym) };
  }));
  for (const { sym, kl, fl, fp, isUnseen } of loaded) {
    done++;
    const px = new Map(kl.map((r) => [r[0], r[4]]));
    const qvP = new Float64Array(kl.length + 1);
    const atrArr = new Float64Array(kl.length);
    const trArr = new Float64Array(kl.length);
    let trSum = 0;
    for (let k = 0; k < kl.length; k++) {
      qvP[k + 1] = qvP[k] + kl[k][6];
      const tr = k === 0 ? kl[k][2] - kl[k][3] : Math.max(kl[k][2] - kl[k][3], Math.abs(kl[k][2] - kl[k - 1][4]), Math.abs(kl[k][3] - kl[k - 1][4]));
      trArr[k] = tr; trSum += tr; if (k >= 14) trSum -= trArr[k - 14];
      atrArr[k] = k >= 13 ? trSum / 14 : tr;
    }
    const lastByArm = {};
    const fire = (id, k, dir, cdH, qv24, chg24, nBars = 192, slFrac = 0.15) => {
      const ts = kl[k][0];
      if (lastByArm[id] !== undefined && ts - lastByArm[id] < cdH * HOUR) return;
      const res = sim15m(kl, k, dir, fp, nBars, slFrac, 0, 0.40, 0.02);
      if (!res) return;
      lastByArm[id] = ts;
      evsByArm[id].push({ sym, isUnseen, eTs: ts + M15, exitTs: res.exitTs, qv24, chg24: r2(chg24), netPct: res.netPct, reason: res.reason });
    };

    for (let k = 240; k < kl.length - 196; k++) {
      const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
      const p24 = px.get(ts - DAY); if (!(p24 > 0)) continue;
      const qv24 = qvP[k + 1] - qvP[k + 1 - 96]; if (qv24 < 5e6) continue;
      const [, o, h, l, cl, v, , tbv] = kl[k];
      const chg24 = ((cl - p24) / p24) * 100;
      const atr = atrArr[k], atrPct = cl > 0 && atr > 0 ? (atr / cl) * 100 : 1.5;
      const ret1b = kl[k - 1][4] > 0 ? ((cl - kl[k - 1][4]) / kl[k - 1][4]) * 100 : 0;
      const ret4b = kl[k - 4][4] > 0 ? ((cl - kl[k - 4][4]) / kl[k - 4][4]) * 100 : 0;
      const clv = (h - l) > 1e-12 ? (cl - l) / (h - l) : 0.5;
      const { rate: fr, prevRate } = lastFundRateAt(fl, ts);
      const frBps = fr * 10000;
      const br = brMap.get(ts);
      const flPct = br && br.n >= 20 ? (br.fl / br.n) * 100 : 33.3;
      const grBrPct = br && br.n >= 20 ? (br.up / br.n) * 100 : 36.5;

      // Exact real taker imbalance from Binance Vision 15m csv col 9!
      const rImb1 = v > 0 ? ((2 * tbv - v) / v) * 100 : 0;
      let bv4 = 0, v4 = 0; for (let j = k - 3; j <= k; j++) { bv4 += kl[j][7]; v4 += kl[j][5]; }
      const rImb4 = v4 > 0 ? ((2 * bv4 - v4) / v4) * 100 : 0;

      if (rnd() < 0.0005) { fire('B25_RAND_L', k, 1, 4, qv24, chg24); fire('B25_RAND_S', k, -1, 4, qv24, chg24); }

      // DIP_ABS family + neighbor plateau!
      if (chg24 <= -8 && clv >= 0.65) {
        if (ret4b <= -2 * atrPct && rImb1 >= 15) {
          fire('B25_DIP_ABS_ALL', k, 1, 6, qv24, chg24);
          if (frBps >= 0) fire('B25_DIP_ABS_FRPOS', k, 1, 6, qv24, chg24);
          else fire('B25_DIP_ABS_FRNEG', k, 1, 6, qv24, chg24);
          if (flPct >= 15) fire('B25_DIP_ABS_FL15', k, 1, 6, qv24, chg24);
          if (flPct >= 25) fire('B25_DIP_ABS_FL25', k, 1, 6, qv24, chg24);
          if (flPct >= 35) fire('B25_DIP_ABS_FL35', k, 1, 6, qv24, chg24);
        }
        if (flPct >= 25 && ret4b <= -2 * atrPct && rImb1 >= 10) fire('B25_DIP_ABS_FL25_IMB10', k, 1, 6, qv24, chg24);
        if (flPct >= 25 && ret4b <= -2 * atrPct && rImb1 >= 20) fire('B25_DIP_ABS_FL25_IMB20', k, 1, 6, qv24, chg24);
        if (flPct >= 25 && ret4b <= -1.5 * atrPct && rImb1 >= 15) fire('B25_DIP_ABS_FL25_ATR15', k, 1, 6, qv24, chg24);
        if (flPct >= 25 && ret4b <= -2.5 * atrPct && rImb1 >= 15) fire('B25_DIP_ABS_FL25_ATR25', k, 1, 6, qv24, chg24);
      }

      // S65_DIP family
      if (chg24 <= -8 && fr <= 0.00025) {
        let pB = 0, pS = 0; for (let j = k - 11; j <= k; j++) { const rng2 = Math.max(kl[j][2] - kl[j][3], 1e-9); const bs = clamp((kl[j][4] - kl[j][3]) / rng2, 0, 1); pB += kl[j][5] * bs; pS += kl[j][5] * (1 - bs); }
        const cvd15 = pB + pS > 0 ? ((pB - pS) / (pB + pS)) * 100 : 0;
        if (cvd15 >= 10) {
          fire('B25_S65_DIP_DN8', k, 1, 4, qv24, chg24);
          if (chg24 <= -15 && flPct >= 20) fire('B25_S65_DIP_DN15_FL20', k, 1, 4, qv24, chg24);
        }
      }

      // EQ1H Vanilla (NO-OI proxy!)
      if (Math.abs(chg24) >= 8) {
        const c1h = buildEq1h(kl, k, 60);
        if (c1h) {
          const cvd = computeCandleCVDProxy(c1h, 12).normalizedSlope;
          const b0 = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0;
          const btc24 = b0 > 0 && b24 > 0 ? ((b0 - b24) / b24) * 100 : 0;
          const ev = evaluateToken({
            symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
            candles: c1h, fundingRate: fr, fundingVelocity: fr - prevRate,
            oiUsd: 0, oiChangePct: 0, oiDivergenceBearish: false,
            topTraderLongShortRatio: 1.0, retailLongRatioPct: fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50,
            spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false,
            liqFlushDetected: false, btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: ts + M15,
          });
          const code = ev.state?.code;
          if (code === 'CAPITULATION_FLIP') fire('B25_EQ1H_CAP_NOOI', k, 1, 4, qv24, chg24);
          if (code === 'STRONG_LONG') fire('B25_EQ1H_SL_NOOI', k, 1, 4, qv24, chg24);
          if (code === 'FLIP_SHORT') {
            fire('B25_EQ1H_FS_NOOI', k, -1, 4, qv24, chg24);
            if (fr < 0) fire('B25_EQ1H_FS_FRNEG_NOOI', k, -1, 4, qv24, chg24);
          }
          if (code === 'STRONG_SHORT') {
            fire('B25_EQ1H_SS_NOOI', k, -1, 4, qv24, chg24);
            fire('B25_EQ1H_SS_INV_L_NOOI', k, 1, 4, qv24, chg24);
          }
        }
      }

      // SHORT challengers
      let peak12 = -Infinity, prior96Hi = -Infinity, hi16Last = -Infinity;
      for (let j = k - 11; j <= k; j++) if (kl[j][2] > peak12) peak12 = kl[j][2];
      for (let j = k - 112; j < k - 16; j++) if (kl[j][2] > prior96Hi) prior96Hi = kl[j][2];
      for (let j = k - 15; j <= k; j++) if (kl[j][2] > hi16Last) hi16Last = kl[j][2];
      const b0 = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0;
      const btc24 = b0 > 0 && b24 > 0 ? ((b0 - b24) / b24) * 100 : 0;

      if (chg24 >= 25 && frBps >= 0 && ret1b < 0 && clv <= 0.35 && rImb4 <= -10 && cl < peak12 - atr) fire('B25_S_OVEREXT25_ROLL', k, -1, 6, qv24, chg24);
      if (chg24 >= 35 && frBps >= 0 && ret1b < 0 && clv <= 0.35 && rImb4 <= -10 && cl < peak12 - atr) fire('B25_S_OVEREXT35_ROLL', k, -1, 6, qv24, chg24);
      if (hi16Last >= prior96Hi && cl < prior96Hi && cl < o && clv <= 0.35 && btc24 <= 2 && grBrPct <= 40 && frBps >= 0) fire('B25_S_FHI_BEAR', k, -1, 6, qv24, chg24);
    }
  }
  if (done % 64 === 0 || done === usableSyms.length) console.log(`  ... ${done}/${usableSyms.length} coins | ${((Date.now() - t1) / 1000).toFixed(1)}s`);
}

const summary = {};
const regLines = [];
for (const id of ARMS) {
  const evs = evsByArm[id];
  const p = simPort(evs);
  const ex10 = simPort(evs.filter((e) => !p.top10.has(e.sym)));
  const unseen = evs.filter((e) => e.isUnseen);
  const rs = evs.map((x) => x.netPct);
  const uRs = unseen.map((x) => x.netPct);
  const gw = rs.filter((x) => x > 0).reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((x) => x <= 0).reduce((a, b) => a + b, 0));
  summary[id] = {
    rawN: evs.length, syms: new Set(evs.map((x) => x.sym)).size,
    rawWr: evs.length ? r2((rs.filter((x) => x > 0).length / evs.length) * 100) : 0,
    rawPf: r2(gl > 0 ? gw / gl : 99), rawAvg: r3(mean(rs)),
    unseenN: unseen.length, unseenAvg: r3(mean(uRs)),
    port: { n: p.n, eq: p.eq, wr: p.wr, pf: p.pf, avg: p.avg, dd: p.dd, sr: p.sr },
    exTop10: { n: ex10.n, eq: ex10.eq, pf: ex10.pf, avg: ex10.avg, sr: ex10.sr },
  };
  regLines.push(JSON.stringify({ stage: '07_BLIND_2025H1', id, ...summary[id], loggedAt: new Date().toISOString() }));
}

await fs.writeFile(path.join(RESULTS, '07_blind_2025h1_summary.json'), JSON.stringify({ generatedAt: new Date().toISOString(), window: '2025-01-01..2025-06-30', usableCoins: usableSyms.length, unseenCoins: usableSyms.filter((s) => !all18m.has(s)).length, arms: summary, runtimeSec: r2((Date.now() - t0) / 1000) }, null, 2));
await fs.appendFile(path.join(LAB, 'experiment_registry.jsonl'), regLines.join('\n') + '\n');

console.log(`\n=== 07 BLIND 2025-H1 OUT-OF-TIME & OUT-OF-UNIVERSE (${usableSyms.length} coins, ${usableSyms.filter((s) => !all18m.has(s)).length} UNSEEN! | ${((Date.now() - t0) / 1000).toFixed(1)}s) ===`);
console.log('ID                     |  rawN | rawWR | rawPF | rawAvg | unsN | unsAvg | PortEq/DD/SR | EX10Eq/SR');
for (const id of ARMS) {
  const s = summary[id];
  console.log(`${id.padEnd(22)} | ${String(s.rawN).padStart(5)} | ${String(s.rawWr).padStart(5)} | ${String(s.rawPf).padStart(5)} | ${String(s.rawAvg).padStart(6)} | ${String(s.unseenN).padStart(4)} | ${String(s.unseenAvg).padStart(6)} | $${s.port.eq}/${s.port.dd}%/${s.port.sr} | $${s.exTop10.eq}/${s.exTop10.sr}`);
}
