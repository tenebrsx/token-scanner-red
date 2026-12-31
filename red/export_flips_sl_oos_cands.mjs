/**
 * export_flips_sl_oos_cands.mjs
 *
 * Exports exact `FLIP_SHORT` and `STRONG_LONG` OOS candidates (2025-10-01 -> 2026-12-25)
 * from `src/engine/stateMachine.js` using isolated `token_scanner_cache_red/` for native 1m audit.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { evaluateToken } from '../src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '../src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '../src/backtest/shadowWalletResMom.js';

const RED_ROOT = '/Users/tenebrisx/Downloads/token-scanner red';
const CACHE = path.join(RED_ROOT, 'token_scanner_cache_red');
const FDIR = path.join(CACHE, 'mega_7y/funding');
const OUT_JSON = path.join(RED_ROOT, 'red/flips_sl_oos_cands.json');

const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];

const HOUR = 3_600_000;
const DAY = 86_400_000;
const M1 = 60_000;
const OOS_START = Date.UTC(2025, 9, 1);
const OOS_END = Date.UTC(2026, 11, 25);

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const mp = new Map();
  if (!Array.isArray(arr)) return [];
  for (const e of arr) {
    const rt = Array.isArray(e) ? +e[0] : +e?.time;
    const rr = Array.isArray(e) ? +e[1] : +e?.rate;
    if (rt > 0 && Number.isFinite(rr)) mp.set(Math.round(rt / M1) * M1, rr);
  }
  return [...mp.entries()].sort((a, b) => a[0] - b[0]).map(([t, r]) => ({ t, r }));
}
function ub(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; }
  return lo;
}
function fastFundAt(fl, tsArr, ts) {
  const i = ub(tsArr, ts) - 1;
  return { rate: i >= 0 ? fl[i].r : 0, prevRate: i >= 1 ? fl[i - 1].r : (i >= 0 ? fl[i].r : 0) };
}
function agg1h(kl) {
  const mp = new Map();
  for (const r of kl) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR;
    const ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function atrFracAt(kl, k, n = 14) {
  let sum = 0, cnt = 0;
  for (let i = Math.max(1, k - n + 1); i <= k; i++) {
    const h = kl[i][2], l = kl[i][3], pc = kl[i - 1][4];
    sum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    cnt++;
  }
  return cnt > 0 && kl[k][4] > 0 ? (sum / cnt) / kl[k][4] : 0.02;
}

const btcPx = new Map();
{
  const klArr = [];
  for (const [v] of VAULTS) { const k = await readJson(path.join(CACHE, v, 'klines15m', 'BTCUSDT.json')); if (Array.isArray(k)) klArr.push(...k); }
  for (const r of agg1h(klArr)) btcPx.set(r[0], r[4]);
}

const sSet = new Set();
for (const [v] of VAULTS) {
  for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) {
    if (!f.endsWith('.json')) continue;
    const s = f.replace('.json', '');
    if (s !== 'BTCUSDT' && !isExcludedResMomSymbol(s)) sSet.add(s);
  }
}

const flipShortCands = [];
const strongLongCands = [];

for (const sym of [...sSet].sort()) {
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

  const kl = agg1h(klArr);
  const px = new Map();
  const qvPref = new Float64Array(kl.length + 1);
  for (let k = 0; k < kl.length; k++) { px.set(kl[k][0], kl[k][4]); qvPref[k + 1] = qvPref[k] + (kl[k][6] || 0); }

  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const flTs = new Float64Array(fl.length);
  for (let i = 0; i < fl.length; i++) flTs[i] = fl[i].t;

  const last = {};
  for (let k = 60; k < kl.length - 50; k++) {
    const ts = kl[k][0];
    if (ts < OOS_START || ts > OOS_END) continue;
    const cl = kl[k][4], p24 = px.get(ts - DAY);
    if (!(cl > 0 && p24 > 0)) continue;
    const qv24 = qvPref[k + 1] - qvPref[Math.max(0, k + 1 - 24)];
    const chg24 = ((cl - p24) / p24) * 100;
    if (qv24 < 5e6 || Math.abs(chg24) < 8) continue;

    const mTs = ts - HOUR;
    const oi0 = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR];
    const oiChg4 = oi0 > 0 && oi4 > 0 ? ((oi0 - oi4) / oi4) * 100 : 0;
    let peakOi = oi0;
    for (let j = 3; j <= 12; j++) { const v = +oi[mTs - j * HOUR]; if (v > peakOi) peakOi = v; }
    let l4H = -Infinity, pH = -Infinity;
    for (let j = k - 3; j <= k; j++) if (kl[j][2] > l4H) l4H = kl[j][2];
    for (let j = k - 11; j <= k - 4; j++) if (kl[j][2] > pH) pH = kl[j][2];
    const oiDivBear = oi0 > 0 && l4H > pH && oi0 < peakOi * 0.96;

    const wv = +wh[mTs], rv = +rt[mTs];
    const topRatio = Number.isFinite(wv) && wv > 0 ? wv : 1.0;
    const { rate: fr, prevRate } = fastFundAt(fl, flTs, ts);
    const retailPct = Number.isFinite(rv) && rv > 0 && rv < 100 ? rv : (fr > 0.0003 ? 67 : fr < -0.001 ? 34 : 50);

    const bNow = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0;
    const btc24 = bNow > 0 && b24 > 0 ? ((bNow - b24) / b24) * 100 : 0;

    const slc = new Array(49);
    for (let j = 0; j < 49; j++) {
      const x = kl[k - 48 + j];
      slc[j] = { time: x[0], open: x[1], high: x[2], low: x[3], close: x[4], volume: x[5] || 0 };
    }
    const cvd = computeCandleCVDProxy(slc, 12).normalizedSlope;
    const ev = evaluateToken({
      symbol: sym, exchange: 'BINANCE', price: cl, change24hPct: chg24, quoteVolume24h: qv24,
      candles: slc, fundingRate: fr, fundingVelocity: fr - prevRate, oiUsd: oi0 || 0, oiChangePct: oiChg4,
      oiDivergenceBearish: oiDivBear, topTraderLongShortRatio: topRatio, retailLongRatioPct: retailPct,
      spotCvdSlope: cvd, perpCvdSlope: cvd, hasOnChainData: false,
      liqFlushDetected: chg24 <= -14 && oiChg4 <= -8, btcRelativeStrengthPct: chg24 - btc24, evaluatedAtMs: ts + HOUR,
    });
    const code = ev.state?.code;
    if (code !== 'FLIP_SHORT' && code !== 'STRONG_LONG') continue;
    if (last[code] !== undefined && ts - last[code] < 6 * HOUR) continue;
    last[code] = ts;

    const tp = ev.tradePlan || {};
    const rawSl = tp.stopLoss > 0 ? Math.abs(cl - tp.stopLoss) / cl : 0.10;
    const tp2D = tp.tp2 > 0 ? Math.abs(tp.tp2 - cl) / cl : 0.20;
    const rec = {
      sym, code, sigTs: ts, eTs: kl[k + 1][0],
      ym: new Date(kl[k + 1][0]).toISOString().slice(0, 7),
      close: cl, atrFrac: atrFracAt(kl, k, 14),
      rawSl, tp2D, chg24, qv24, frBps: fr * 10000, oiChg4,
    };
    if (code === 'FLIP_SHORT') flipShortCands.push(rec);
    else strongLongCands.push(rec);
  }
}

await fs.writeFile(OUT_JSON, JSON.stringify({ flipShort: flipShortCands, strongLong: strongLongCands }, null, 2) + '\n');
console.log(`Exported FLIP_SHORT=${flipShortCands.length} & STRONG_LONG=${strongLongCands.length} -> ${OUT_JSON}`);
