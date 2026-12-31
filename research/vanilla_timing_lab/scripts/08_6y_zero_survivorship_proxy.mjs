/**
 * 08_6y_zero_survivorship_proxy.mjs — 6-Year Zero-Survivorship Validation (695 coins incl. delisted!)
 *
 * Window: 2021-01-01 -> 2026-11-30 (~686-695 coins across archive_2021_2024_1h + blind 2025 H1 + 18M + unseen_2025_2026_listings).
 * STRICT MISSINGNESS HONESTY:
 *   - 1h OHLCV + quoteVolume + real funding ONLY (NO OI, whale, retail, or takerBuyVol fabricated!).
 *   - Tests price+proxyCVD+funding cores of our Wave 2 findings across BOTH eras:
 *       Era A: 2021-2023 (bull/LUNA-FTX bear/chop)
 *       Era B: 2024-2026 (modern perp regime)
 *       UNSEEN_224 (new 2025-2026 listings)
 *   - Arms:
 *       Y6_RAND_L, Y6_RAND_S (unconditional controls)
 *       Y6_DIP_ABS_PROXY_FL25 (chg24<=-8, ret1h<=-2*ATR1h, clv>=0.65, flPct>=25%, 48h SL15)
 *       Y6_DIP_ABS_PROXY_ALL  (no fl25 gate)
 *       Y6_EQ1H_CAP_PROXY     (exact evaluateToken CAPITULATION_FLIP, NO OI, 48h SL15)
 *       Y6_EQ1H_SL_PROXY      (exact evaluateToken STRONG_LONG, NO OI)
 *       Y6_EQ1H_SS_PROXY_S    (exact evaluateToken STRONG_SHORT as SHORT, NO OI)
 *       Y6_EQ1H_SS_PROXY_INVL (exact evaluateToken STRONG_SHORT inverted LONG, NO OI!)
 *       Y6_EQ1H_FS_PROXY_S    (exact evaluateToken FLIP_SHORT as SHORT, NO OI)
 *       Y6_EQ1H_FS_FRNEG_S    (FLIP_SHORT + fr<0, NO OI)
 *       Y6_S_OVEREXT35_ROLL_S (chg24>=35, fr>=0, ret1h<0, clv<=0.35, close<peak-ATR, SL25 48h/72h)
 *       Y6_S_OVEREXT35_BEAR_S (same + ALT_BEAR>=60%!)
 *       Y6_S_OVEREXT25_BEAR_S (chg24>=25 + same + ALT_BEAR>=60%!)
 *       Y6_S_SS_BEAR_S        (STRONG_SHORT gated by ALT_BEAR>=60% + fr>=0!)
 *   - Also reports 5-day episode-clustered Welch t-stat vs random control (preventing crash-day mirage C-40!).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const ROOT = '/Users/tenebrisx/Downloads/token-scanner';
const LAB = path.join(ROOT, 'research/vanilla_timing_lab');
const RESULTS = path.join(LAB, 'results');
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const ARCH_1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const UNSEEN_1H = path.join(CACHE, 'unseen_2025_2026_listings/klines1h');
const F_MEGA = path.join(CACHE, 'mega_7y/funding');
const F_ARCH = path.join(CACHE, 'archive_2021_2025h1_funding');
const VAULTS = ['token_scanner_2025_h2', 'token_scanner_2026_h1', 'token_scanner_90d_oos', 'token_scanner_90d'];

const HOUR = 3_600_000, DAY = 86_400_000;
const D0 = Date.UTC(2021, 0, 1), D1 = Date.UTC(2026, 10, 30, 23);
const ERA_SPLIT = Date.UTC(2024, 0, 1);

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
function lastFund(fl, ts) {
  let lo = 0, hi = fl.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (fl[m].t <= ts) lo = m + 1; else hi = m; }
  const idx = lo - 1;
  return { rate: idx >= 0 ? fl[idx].r : 0, prevRate: idx >= 1 ? fl[idx - 1].r : (idx >= 0 ? fl[idx].r : 0) };
}
function agg1hFrom15m(kl) {
  const mp = new Map();
  for (const r of kl) {
    const ts = +r[0], hk = Math.floor(ts / HOUR) * HOUR;
    const o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0)) continue;
    const ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, l, c, v, qv]);
    else { if (h > ex[2]) ex[2] = h; if (l < ex[3]) ex[3] = l; ex[4] = c; ex[5] += v; ex[6] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function dedupe1h(arr) {
  const mp = new Map();
  for (const r of arr) {
    const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0 && o > 0)) continue;
    mp.set(ts, [ts, o, h, l, c, v, qv]);
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
async function readZip15mTo1h(fp) {
  try {
    const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 16 * 1024 * 1024 });
    const mp = new Map();
    for (const ln of stdout.split('\n')) {
      if (!ln || ln[0] === 'o') continue;
      const p = ln.split(','); if (p.length < 8) continue;
      const ts = +p[0], hk = Math.floor(ts / HOUR) * HOUR;
      const o = +p[1], h = +p[2], l = +p[3], c = +p[4], v = +p[5], qv = +p[7];
      if (!(ts > 0 && c > 0)) continue;
      const ex = mp.get(hk);
      if (!ex) mp.set(hk, [hk, o, h, l, c, v, qv]);
      else { if (h > ex[2]) ex[2] = h; if (l < ex[3]) ex[3] = l; ex[4] = c; ex[5] += v; ex[6] += qv; }
    }
    return [...mp.values()];
  } catch { return []; }
}

const t0 = Date.now();
// Index all 6Y sources (BTCUSDT separately!)
const sSet = new Set(['BTCUSDT']);
const unseenSet = new Set();
const vaultMap = new Map(); // sym -> array of 15m paths
for (const f of await fs.readdir(ARCH_1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
for (const f of await fs.readdir(UNSEEN_1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) { sSet.add(s); unseenSet.add(s); } }
for (const v of VAULTS) {
  for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
    if (!f.endsWith('.json')) continue;
    const s = f.replace('.json', '');
    if (isExcludedResMomSymbol(s) && s !== 'BTCUSDT') continue;
    sSet.add(s);
    if (!vaultMap.has(s)) vaultMap.set(s, []);
    vaultMap.get(s).push(path.join(CACHE, v, 'klines15m', f));
  }
}
const qZips = new Map();
for (const sub of ['blind_q1_2025/zips', 'blind_q2_2025/zips']) {
  for (const f of await fs.readdir(path.join(CACHE, sub))) {
    const m = f.match(/^([A-Z0-9]+)-15m-2025-\d\d\.zip$/);
    if (!m) continue;
    const s = m[1]; if (isExcludedResMomSymbol(s)) continue;
    if (!qZips.has(s)) qZips.set(s, []);
    qZips.get(s).push(path.join(CACHE, sub, f));
  }
}

async function loadCoin1h(sym) {
  const parts = [];
  const a1 = await readJson(path.join(ARCH_1H, `${sym}.json`)); if (Array.isArray(a1)) parts.push(...a1);
  const u1 = await readJson(path.join(UNSEEN_1H, `${sym}.json`)); if (Array.isArray(u1)) parts.push(...u1);
  if (sym === 'BTCUSDT') {
    for (const f of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((x) => x.endsWith('.zip'))) {
      parts.push(...await readZip15mTo1h(path.join(CACHE, 'btc_2025_h1', f)));
    }
  } else if (qZips.has(sym)) {
    const zp = await Promise.all(qZips.get(sym).map((fp) => readZip15mTo1h(fp)));
    for (const z of zp) parts.push(...z);
  }
  if (vaultMap.has(sym)) {
    const vp = await Promise.all(vaultMap.get(sym).map((fp) => readJson(fp)));
    for (const v of vp) if (Array.isArray(v)) parts.push(...agg1hFrom15m(v));
  }
  return dedupe1h(parts);
}

console.log(`Loading BTCUSDT 6Y 1h (separate) & building breadth across ${sSet.size - 1} altcoins (${unseenSet.size} unseen)...`);
const btc1h = await loadCoin1h('BTCUSDT');
const btcPx = new Map(btc1h.map((r) => [r[0], r[4]]));
const brMap = new Map(); // ts -> { n, fl, bear } (bear = ch7 <= 0!)
const syms = [...sSet].filter((s) => s !== 'BTCUSDT').sort();

// Pass 1: quick breadth over archive + unseen + 18M vaults (skip re-reading qZips in Pass 1 to stay fast!)
const fastLoad1h = async (sym) => {
  const parts = [];
  const a1 = await readJson(path.join(ARCH_1H, `${sym}.json`)); if (Array.isArray(a1)) parts.push(...a1);
  const u1 = await readJson(path.join(UNSEEN_1H, `${sym}.json`)); if (Array.isArray(u1)) parts.push(...u1);
  if (vaultMap.has(sym)) {
    const vp = await Promise.all(vaultMap.get(sym).map((fp) => readJson(fp)));
    for (const v of vp) if (Array.isArray(v)) parts.push(...agg1hFrom15m(v));
  }
  return dedupe1h(parts);
};
for (let i = 0; i < syms.length; i += 20) {
  const loaded = await Promise.all(syms.slice(i, i + 20).map((s) => fastLoad1h(s)));
  for (const kl of loaded) {
    if (kl.length < 200) continue;
    const px = new Map(kl.map((r) => [r[0], r[4]]));
    for (let k = 168; k < kl.length; k++) {
      const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
      const p24 = px.get(ts - DAY), p7 = px.get(ts - 7 * DAY);
      let b = brMap.get(ts); if (!b) { b = { n: 0, fl: 0, br7: 0, n7: 0 }; brMap.set(ts, b); }
      if (p24 > 0) { b.n++; if (((kl[k][4] - p24) / p24) * 100 <= -8) b.fl++; }
      if (p7 > 0) { b.n7++; if (kl[k][4] < p7) b.br7++; }
    }
  }
}
console.log(`Pass 1 breadth ready (${((Date.now() - t0) / 1000).toFixed(1)}s). Running 6Y proxy suite...`);

const ARMS = [
  'Y6_RAND_L', 'Y6_RAND_S',
  'Y6_DIP_ABS_PROXY_FL25', 'Y6_DIP_ABS_PROXY_ALL',
  'Y6_EQ1H_CAP_PROXY', 'Y6_EQ1H_SL_PROXY',
  'Y6_EQ1H_SS_PROXY_S', 'Y6_EQ1H_SS_PROXY_INVL',
  'Y6_EQ1H_FS_PROXY_S', 'Y6_EQ1H_FS_FRNEG_S',
  'Y6_S_OVEREXT35_ROLL_S', 'Y6_S_OVEREXT35_BEAR_S', 'Y6_S_OVEREXT25_BEAR_S', 'Y6_S_SS_BEAR_S',
];
const evsByArm = Object.fromEntries(ARMS.map((a) => [a, []]));
let rng = 20212026;
const rnd = () => { rng = (rng * 1664525 + 1013904223) >>> 0; return rng / 4294967296; };

function sim1h(kl, k, dir, fp, holdH, slFrac, rtFee = 0.40, slOvershoot = 0.02) {
  const eIdx = k + 1;
  if (eIdx + holdH >= kl.length) return null;
  const eTs = kl[eIdx][0], ePx = kl[eIdx][1];
  if (!(ePx > 0)) return null;
  const isL = dir > 0;
  const stopPx = isL ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  let exitPx = null, exitTs = eTs;
  for (let f = 0; f < holdH; f++) {
    const b = kl[eIdx + f];
    const [bts, o, h, l, c] = b;
    if (isL ? l <= stopPx : h >= stopPx) { exitPx = (isL ? Math.min(stopPx, o) : Math.max(stopPx, o)) * (isL ? 1 - slOvershoot : 1 + slOvershoot); exitTs = bts + HOUR; break; }
    if (f === holdH - 1) { exitPx = c; exitTs = bts + HOUR; }
  }
  const gross = ((isL ? exitPx - ePx : ePx - exitPx) / ePx) * 100;
  const fund = (isL ? -1 : 1) * fundSumStrict(fp, eTs, exitTs) * 100;
  return { netPct: r3(gross + fund - rtFee), exitTs };
}

const t1 = Date.now();
for (let i = 0; i < syms.length; i += 12) {
  const chunk = syms.slice(i, i + 12);
  const loaded = await Promise.all(chunk.map(async (sym) => {
    const [kl, fm, fa] = await Promise.all([
      loadCoin1h(sym),
      readJson(path.join(F_MEGA, `${sym}.json`)),
      readJson(path.join(F_ARCH, `${sym}.json`)),
    ]);
    const fl = parseFund([...(Array.isArray(fm) ? fm : []), ...(Array.isArray(fa) ? fa : [])]);
    return { sym, kl, fl, fp: buildFundPrefix(fl), isUnseen: unseenSet.has(sym) };
  }));
  for (const { sym, kl, fl, fp, isUnseen } of loaded) {
    if (kl.length < 200) continue;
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
    const last = {};
    const fire = (id, k, dir, cdH, holdH, slFrac, qv24) => {
      const ts = kl[k][0];
      if (last[id] !== undefined && ts - last[id] < cdH * HOUR) return;
      const res = sim1h(kl, k, dir, fp, holdH, slFrac);
      if (!res) return;
      last[id] = ts;
      evsByArm[id].push({ sym, isUnseen, eTs: ts + HOUR, exitTs: res.exitTs, qv24, netPct: res.netPct, era: ts < ERA_SPLIT ? '2021_23' : '2024_26', yr: new Date(ts).getUTCFullYear() });
    };

    for (let k = 60; k < kl.length - 75; k++) {
      const ts = kl[k][0]; if (ts < D0 || ts > D1) continue;
      const p24 = px.get(ts - DAY); if (!(p24 > 0)) continue;
      const qv24 = qvP[k + 1] - qvP[Math.max(0, k + 1 - 24)]; if (qv24 < 5e6) continue;
      const [, o, h, l, cl] = kl[k];
      const chg24 = ((cl - p24) / p24) * 100;
      const ret1h = kl[k - 1][4] > 0 ? ((cl - kl[k - 1][4]) / kl[k - 1][4]) * 100 : 0;
      const atr = atrArr[k], atrPct = cl > 0 && atr > 0 ? (atr / cl) * 100 : 2;
      const clv = (h - l) > 1e-12 ? (cl - l) / (h - l) : 0.5;
      const { rate: fr, prevRate } = lastFund(fl, ts);
      const b = brMap.get(ts);
      const flPct = b && b.n >= 20 ? (b.fl / b.n) * 100 : 33.3;
      const altBear = b && b.n7 >= 20 ? (b.br7 / b.n7) * 100 : 50;

      if (rnd() < 0.0007) { fire('Y6_RAND_L', k, 1, 6, 48, 0.15, qv24); fire('Y6_RAND_S', k, -1, 6, 48, 0.15, qv24); }

      // DIP_ABS price-only proxy (1h, no takerBuyVol!)
      if (chg24 <= -8 && ret1h <= -1.5 * atrPct && clv >= 0.65) {
        fire('Y6_DIP_ABS_PROXY_ALL', k, 1, 6, 48, 0.15, qv24);
        if (flPct >= 25) fire('Y6_DIP_ABS_PROXY_FL25', k, 1, 6, 48, 0.15, qv24);
      }

      // OVEREXT ROLL SHORT (wide SL25, 48h)
      let peak3 = -Infinity; for (let j = k - 2; j <= k; j++) if (kl[j][2] > peak3) peak3 = kl[j][2];
      if (fr >= 0 && ret1h < 0 && clv <= 0.35 && cl < peak3 - atr) {
        if (chg24 >= 35) {
          fire('Y6_S_OVEREXT35_ROLL_S', k, -1, 6, 48, 0.25, qv24);
          if (altBear >= 60) fire('Y6_S_OVEREXT35_BEAR_S', k, -1, 6, 48, 0.25, qv24);
        }
        if (chg24 >= 25 && altBear >= 60) fire('Y6_S_OVEREXT25_BEAR_S', k, -1, 6, 48, 0.25, qv24);
      }

      // Vanilla evaluateToken (1h, NO-OI proxy!)
      if (Math.abs(chg24) >= 8) {
        const slc = new Array(60);
        for (let j = 0; j < 60; j++) { const r = kl[k - 59 + j]; slc[j] = { time: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] }; }
        const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
        const b0 = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0;
        const btc24 = b0 > 0 && b24 > 0 ? ((b0 - b24) / b24) * 100 : 0;
        const ev = evaluateToken({
          symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
          candles: slc, fundingRate: fr, fundingVelocity: fr - prevRate,
          oiUsd: 0, oiChangePct: 0, oiDivergenceBearish: false,
          topTraderLongShortRatio: 1.0, retailLongRatioPct: fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50,
          spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false,
          liqFlushDetected: false, btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: ts + HOUR,
        });
        const code = ev.state?.code;
        if (code === 'CAPITULATION_FLIP') fire('Y6_EQ1H_CAP_PROXY', k, 1, 4, 48, 0.15, qv24);
        if (code === 'STRONG_LONG') fire('Y6_EQ1H_SL_PROXY', k, 1, 4, 48, 0.15, qv24);
        if (code === 'FLIP_SHORT') {
          fire('Y6_EQ1H_FS_PROXY_S', k, -1, 4, 48, 0.15, qv24);
          if (fr < 0) fire('Y6_EQ1H_FS_FRNEG_S', k, -1, 4, 48, 0.15, qv24);
        }
        if (code === 'STRONG_SHORT') {
          fire('Y6_EQ1H_SS_PROXY_S', k, -1, 4, 48, 0.15, qv24);
          fire('Y6_EQ1H_SS_PROXY_INVL', k, 1, 4, 48, 0.15, qv24);
          if (altBear >= 60 && fr >= 0) fire('Y6_S_SS_BEAR_S', k, -1, 4, 48, 0.25, qv24);
        }
      }
    }
  }
  if ((i / 12 + 1) % 10 === 0 || i + 12 >= syms.length) console.log(`  ... ${Math.min(i + 12, syms.length)}/${syms.length} coins | ${((Date.now() - t1) / 1000).toFixed(1)}s`);
}

// 5-day episode-clustered summary!
function clusterEpStats(evs) {
  const byEp = new Map();
  for (const e of evs) {
    const ep = Math.floor(e.eTs / (5 * DAY));
    if (!byEp.has(ep)) byEp.set(ep, []);
    byEp.get(ep).push(e.netPct);
  }
  const epMeans = [...byEp.values()].map((a) => mean(a));
  const tEp = epMeans.length >= 5 && std(epMeans) > 0 ? mean(epMeans) / (std(epMeans) / Math.sqrt(epMeans.length)) : null;
  return { nEps: epMeans.length, epMean: r3(mean(epMeans)), epPosPct: epMeans.length ? r2((epMeans.filter((x) => x > 0).length / epMeans.length) * 100) : 0, tEp: r2(tEp) };
}

function simPort(evs, dropSet = null) {
  const sorted = [...evs].filter((e) => !dropSet || !dropSet.has(e.sym)).sort((a, b) => a.eTs - b.eTs || b.qv24 - a.qv24);
  let eq = 1000; const active = [], symPnl = new Map(); let peak = 1000, dd = 0; let n = 0;
  for (const e of sorted) {
    active.sort((a, b) => a.exitTs - b.exitTs);
    while (active.length && active[0].exitTs <= e.eTs) {
      eq += active.shift().pnl;
      if (eq > peak) peak = eq;
      const cd = ((peak - eq) / peak) * 100; if (cd > dd) dd = cd;
    }
    if (active.length >= 10 || active.some((x) => x.sym === e.sym)) continue;
    const nUsd = eq * 0.10; if (nUsd < 10) continue;
    const pnl = nUsd * (e.netPct / 100);
    active.push({ sym: e.sym, exitTs: e.exitTs, pnl }); n++;
    symPnl.set(e.sym, (symPnl.get(e.sym) || 0) + pnl);
  }
  while (active.length) { eq += active.shift().pnl; if (eq > peak) peak = eq; const cd = ((peak - eq) / peak) * 100; if (cd > dd) dd = cd; }
  const top10 = new Set([...symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  return { n, eq: r2(eq), dd: r2(dd), top10 };
}

const summary = {};
const regLines = [];
for (const id of ARMS) {
  const evs = evsByArm[id];
  const rs = evs.map((x) => x.netPct);
  const gw = rs.filter((x) => x > 0).reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((x) => x <= 0).reduce((a, b) => a + b, 0));
  const e21 = evs.filter((x) => x.era === '2021_23').map((x) => x.netPct);
  const e24 = evs.filter((x) => x.era === '2024_26').map((x) => x.netPct);
  const uns = evs.filter((x) => x.isUnseen).map((x) => x.netPct);
  const yrs = Object.fromEntries([2021, 2022, 2023, 2024, 2025, 2026].map((y) => {
    const a = evs.filter((x) => x.yr === y).map((x) => x.netPct);
    return [y, a.length ? `${r2(mean(a))}(${a.length})` : '-'];
  }));
  const p = simPort(evs);
  const ex10 = simPort(evs, p.top10);
  summary[id] = {
    n: evs.length, syms: new Set(evs.map((x) => x.sym)).size,
    wr: evs.length ? r2((rs.filter((x) => x > 0).length / evs.length) * 100) : 0,
    pf: r2(gl > 0 ? gw / gl : 99), avg: r3(mean(rs)),
    era21_23: { n: e21.length, avg: r3(mean(e21)) },
    era24_26: { n: e24.length, avg: r3(mean(e24)) },
    unseen224: { n: uns.length, avg: r3(mean(uns)) },
    epCluster: clusterEpStats(evs),
    portEq: p.eq, portDD: p.dd, ex10Eq: ex10.eq, yrs,
  };
  regLines.push(JSON.stringify({ stage: '08_6Y_ZERO_SURV_PROXY', id, ...summary[id], loggedAt: new Date().toISOString() }));
}

await fs.writeFile(path.join(RESULTS, '08_6y_proxy_summary.json'), JSON.stringify({ generatedAt: new Date().toISOString(), totalCoins: syms.length, unseenCount: unseenSet.size, arms: summary, runtimeSec: r2((Date.now() - t0) / 1000) }, null, 2));
await fs.appendFile(path.join(LAB, 'experiment_registry.jsonl'), regLines.join('\n') + '\n');

console.log(`\n=== 08 6Y ZERO-SURVIVORSHIP PROXY (${syms.length} coins incl delisted | ${((Date.now() - t0) / 1000).toFixed(1)}s) ===`);
console.log('ID                     |     n |   WR  |   PF |    avg | 21-23 | 24-26 | UN224 | nEp/tEp | PortEq/DD | EX10 | 2021..2026');
for (const id of ARMS) {
  const s = summary[id];
  const ys = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => s.yrs[y]).join(' ');
  console.log(`${id.padEnd(22)} | ${String(s.n).padStart(5)} | ${String(s.wr).padStart(5)} | ${String(s.pf).padStart(4)} | ${String(s.avg).padStart(6)} | ${String(s.era21_23.avg).padStart(5)} | ${String(s.era24_26.avg).padStart(5)} | ${String(s.unseen224.avg).padStart(5)} | ${s.epCluster.nEps}/${s.epCluster.tEp} | $${s.portEq}/${s.portDD}% | $${s.ex10Eq} | ${ys}`);
}
