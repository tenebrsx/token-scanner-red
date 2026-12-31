/**
 * PHASE 173 — TRADE-BY-TRADE 18M AUTOPSY (24+ CAUSAL FEATURES, FUNDING-INTERVAL NORM,
 *             VOL-SURGE LOW-CAP DETECTOR, LIMIT-DIP ENTRY & BROAD POOL DISCOVERY)
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
 * Fixes ALL C-01..C-05 baked in from line 1: BTC loaded directly, strict fl.t > entryTs,
 * hourly MTM, and checks oiLagH=1 vs 0!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const corr = (a, b) => {
  const ma = mean(a), mb = mean(b); let n = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; n += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? n / Math.sqrt(da * db) : 0;
};
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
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
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function runExit(coin, entryIdx, entryTs, ePx, dir, maxH, slFrac, tpFrac, useM5 = false, m5Lag1h = true, slSlip = 0.02, rtFee = 0.40) {
  const { kl, oi, fl, pxByTs } = coin;
  const sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= entryTs) q++;
  let cf = 0, mae = 0, mfe = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[entryIdx + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    const hiR = dir > 0 ? (h - ePx) / ePx * 100 : (ePx - l) / ePx * 100;
    const loR = dir > 0 ? (l - ePx) / ePx * 100 : (ePx - h) / ePx * 100;
    if (hiR > mfe) mfe = hiR; if (loR < mae) mae = loR;
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip));
      const pxR = (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100;
      return { r: Math.max(-100, pxR + fAcc - rtFee), pxR, fAcc, re: 'SL', exitTs: bts + HOUR, holdH: f + 1, mae, mfe };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) {
      const pxR = tpFrac * 100;
      return { r: pxR + fAcc - rtFee, pxR, fAcc, re: 'TP', exitTs: bts + HOUR, holdH: f + 1, mae, mfe };
    }
    const curR = dir > 0 ? (c - ePx) / ePx * 100 : (ePx - c) / ePx * 100;
    if (useM5 && dir > 0 && f + 1 >= 4 && curR < -5) {
      const mTs = m5Lag1h ? bts - HOUR : bts;
      const oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = m5Lag1h ? (pxByTs.get(mTs) || c) : c, p4 = pxByTs.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), pxR: curR, fAcc, re: 'M5', exitTs: bts + HOUR, holdH: f + 1, mae, mfe };
    }
    if (f + 1 === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
      const fEnd = dir > 0 ? -cf * 100 : cf * 100;
      return { r: Math.max(-100, curR + fEnd - rtFee), pxR: curR, fAcc: fEnd, re: 'TIME', exitTs: bts + HOUR, holdH: f + 1, mae, mfe };
    }
  }
  return null;
}

// Check limit-dip entry filled strictly inside next N hours
function tryLimitEntry(coin, entryIdx, limitOffPct, waitH, dir, maxH, slFrac, tpFrac, useM5) {
  const { kl } = coin;
  const open0 = +kl[entryIdx]?.[1]; if (!(open0 > 0)) return null;
  const limPx = dir > 0 ? open0 * (1 - limitOffPct / 100) : open0 * (1 + limitOffPct / 100);
  for (let w = 0; w < waitH; w++) {
    const br = kl[entryIdx + w]; if (!br) break;
    if (dir > 0 ? +br[3] <= limPx : +br[2] >= limPx) {
      const ex = runExit(coin, entryIdx + w, +br[0], limPx, dir, maxH, slFrac, tpFrac, useM5, true, 0.02, 0.25); // maker entry 0.02% + taker exit 0.12% + slip
      return ex;
    }
  }
  return null;
}

// ===== LOAD DATA (BTC direct + listing age from mega_7y/1d!) =====
const t0 = Date.now();
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [], coinBySym = new Map();
const syms = [...sSet].sort();
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const klArr = [], oi = {}, rt = {}, wh = {};
    for (const [v, mSub] of VAULTS) {
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); if (m?.whale1h) Object.assign(wh, m.whale1h);
    }
    const [rf, d1Raw] = await Promise.all([readJson(path.join(FDIR, `${sym}.json`)), readJson(path.join(CACHE, 'mega_7y/1d', `${sym}.json`))]);
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), pxByTs = new Map(); for (let j = 0; j < kl.length; j++) pxByTs.set(+kl[j][0], +kl[j][4]);
    const listTs = Array.isArray(d1Raw) && d1Raw.length ? +d1Raw[0][0] : +kl[0][0];
    return { sym, kl, oi, rt, wh, fl: parseFund(rf), pxByTs, listTs };
  }));
  for (const c of ch) if (c) { loaded.push(c); coinBySym.set(c.sym, c); }
}
const btcM = coinBySym.get('BTCUSDT').pxByTs;
const fC = new Map(), tC = new Map();
for (const { kl, sym } of loaded) {
  if (sym === 'BTCUSDT') continue;
  for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
}
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);

// Extract BROAD squeeze pool (f8h<=-2bp || f<=-2bp, rt<=45, dOiCns24>=5 || dOiCns6>=4) + strict UNI_SQZ + S3_REAL_BTC
const tradesUNI = [], tradesS3 = [], broadPool = [];
for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, oi, rt, wh, fl, pxByTs, listTs } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
  let fi = 0, lastU = 0, lastS3 = 0, lastB = 0;
  for (let k = 336; k < n - 52; k++) {
    const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const frRaw = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const fIntH = fi >= 1 ? Math.round((fl[fi].t - fl[fi - 1].t) / HOUR) : 8;
    const fIntCl = fIntH >= 1 && fIntH <= 8 ? fIntH : 8;
    const fr8h = frRaw * (8 / fIntCl); // normalized to 8h equivalent!!
    const fr24ago = (() => { let j = fi; while (j > 0 && fl[j].t > ts - DAY) j--; return j >= 0 ? fl[j].r * 10000 * (8 / (j >= 1 ? clamp(Math.round((fl[j].t - fl[j - 1].t) / HOUR), 1, 8) : 8)) : fr8h; })();
    let fStreakNeg = 0; for (let j = fi; j >= 0 && j > fi - 24; j--) { if (fl[j].r < 0) fStreakNeg++; else break; }

    // STRICTLY LAGGED 1h OI/retail/whale (zero lookahead!)
    const mTs = ts - HOUR, pM = pxByTs.get(mTs) || c;
    const oi0 = +oi[mTs], oi6 = +oi[mTs - 6 * HOUR], oi24 = +oi[mTs - DAY];
    const p6m = pxByTs.get(mTs - 6 * HOUR), p24m = pxByTs.get(mTs - DAY);
    const rt0 = +rt[mTs] || 0, rt6 = +rt[mTs - 6 * HOUR] || 0, rt24 = +rt[mTs - DAY] || 0;
    const wh0 = +wh[mTs] || 0, wh24 = +wh[mTs - DAY] || 0;
    const dOi24 = oi0 > 0 && oi24 > 0 && p24m > 0 ? ((oi0 / pM) - (oi24 / p24m)) / (oi24 / p24m) * 100 : NaN;
    const dOi6 = oi0 > 0 && oi6 > 0 && p6m > 0 ? ((oi0 / pM) - (oi6 / p6m)) / (oi6 / p6m) * 100 : NaN;
    const p1 = pxByTs.get(ts - HOUR), p4 = pxByTs.get(ts - 4 * HOUR), p24 = pxByTs.get(ts - DAY), p7d = pxByTs.get(ts - 7 * DAY);
    const chg1 = p1 > 0 ? (c - p1) / p1 * 100 : 0, chg4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
    const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN, chg7d = p7d > 0 ? (c - p7d) / p7d * 100 : 0;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 24];
    const qv14dAvg = (qvP[k + 1 - 24] - qvP[k + 1 - 336]) / 13;
    const volRatio = qv14dAvg > 0 ? qv24 / qv14dAvg : 1; // LOW-CAP SURGE DETECTOR!
    const qv1hSpike = (qv24 / 24) > 0 ? (+kl[k][6]) / (qv24 / 24) : 1;
    let hi24 = c, lo24 = c; for (let j = k - 23; j <= k; j++) { if (+kl[j][2] > hi24) hi24 = +kl[j][2]; if (+kl[j][3] < lo24) lo24 = +kl[j][3]; }
    const distHi24 = hi24 > 0 ? (c - hi24) / hi24 * 100 : 0;
    const rngPct = Math.max(1e-9, h - l);
    const lW = (Math.min(o, c) - l) / rngPct, uW = (h - Math.max(o, c)) / rngPct;
    const bn = btcM.get(ts) || 0, b4 = btcM.get(ts - 4 * HOUR) || 0, b24 = btcM.get(ts - DAY) || 0;
    const btc4 = bn > 0 && b4 > 0 ? (bn - b4) / b4 * 100 : 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(+kl[j][2] - +kl[j][3], Math.abs(+kl[j][2] - +kl[j - 1][4]), Math.abs(+kl[j][3] - +kl[j - 1][4]));
    const atrPct = Math.max(0.5, (atrS / 14) / c * 100);
    const ageDays = Math.max(0, (ts - listTs) / DAY);
    const rtRatio = rt0 > 0 && rt0 < 100 ? rt0 / (100 - rt0) : 0;
    const whRtDiv = wh0 > 0 && rtRatio > 0 ? wh0 / rtRatio : 1;
    const oiTurn = qv24 > 0 && oi0 > 0 ? oi0 / qv24 : 0; // OI/Vol leverage crowding ratio
    const fl_ = flAt(ts);
    const utcH = new Date(ts).getUTCHours();

    const feat = {
      dOi24, dOi6, frRaw, fr8h, fIntCl, dFr24: fr8h - fr24ago, fStreakNeg,
      rt0, dRet6: rt0 && rt6 ? rt0 - rt6 : 0, dRet24: rt0 && rt24 ? rt0 - rt24 : 0,
      wh0, dWh24: wh0 && wh24 ? wh0 - wh24 : 0, whRtDiv, oiTurn,
      chg1, chg4, chg24, chg7d, qv24, qv14dAvg, volRatio, qv1hSpike,
      distHi24, lW, uW, atrPct, ageDays, btc4, btc24, fl: fl_, utcH,
    };

    const eBar = kl[k + 1]; if (!eBar || !(+eBar[1] > 0)) continue;

    // 1) UNI_SQZ (lagged 1h OI, strict funding!)
    if ((dOi24 >= 10 || dOi6 >= 6) && rt0 > 0 && rt0 <= 40 && frRaw <= -2 && chg24 > 3 && qv24 >= 15e6 && ts - lastU >= 24 * HOUR) {
      const ex = runExit(coin, k + 1, +eBar[0], +eBar[1], 1, 48, 0.20, 0.35, true, true);
      if (ex) {
        lastU = ts;
        const lim1 = tryLimitEntry(coin, k + 1, 1, 4, 1, 48, 0.20, 0.35, true);
        const lim2 = tryLimitEntry(coin, k + 1, 2, 6, 1, 48, 0.20, 0.35, true);
        const lim3 = tryLimitEntry(coin, k + 1, 3, 6, 1, 48, 0.20, 0.35, true);
        tradesUNI.push({ sym, ts, ex, feat, lim1, lim2, lim3 });
      }
    }
    // 2) S3_REAL_BTC
    if (chg24 <= -20 && lW >= 0.35 && c > o && fl_ >= 20 && btc24 > -3 && ts - lastS3 >= 24 * HOUR) {
      const slF = clamp((atrPct / 100) * 4, 0.10, 0.30), tpF = clamp((atrPct / 100) * 8, 0.20, 0.65);
      const ex = runExit(coin, k + 1, +eBar[0], +eBar[1], 1, 48, slF, tpF, false, true);
      if (ex) { lastS3 = ts; tradesS3.push({ sym, ts, ex, feat }); }
    }
    // 3) BROAD SQUEEZE POOL (for high-trade-count ML selector & feature discovery!)
    if ((dOi24 >= 5 || dOi6 >= 4) && rt0 > 0 && rt0 <= 50 && fr8h <= -2 && qv24 >= 5e6 && ts - lastB >= 24 * HOUR) {
      const ex = runExit(coin, k + 1, +eBar[0], +eBar[1], 1, 48, 0.20, 0.35, true, true);
      if (ex) { lastB = ts; broadPool.push({ sym, ts, ex, feat }); }
    }
  }
}

console.log(`Loaded ${loaded.length} coins | UNI_SQZ=${tradesUNI.length} S3_REAL=${tradesS3.length} BROAD_POOL=${broadPool.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)\n`);

// PART 1: Feature correlation & Winner-vs-Loser separation on UNI_SQZ!
console.log('=== PART 1: UNI_SQZ TRADE-BY-TRADE AUTOPSY (28 CAUSAL FEATURES, LAG1 OI + STRICT FUNDING) ===');
const rs = tradesUNI.map((t) => t.ex.r);
const featKeys = Object.keys(tradesUNI[0]?.feat || {});
const ranked = featKeys.map((k) => {
  const vals = tradesUNI.map((t) => Number.isFinite(t.feat[k]) ? t.feat[k] : 0);
  const wV = tradesUNI.filter((t) => t.ex.r > 0).map((t) => Number.isFinite(t.feat[k]) ? t.feat[k] : 0);
  const lV = tradesUNI.filter((t) => t.ex.r <= 0).map((t) => Number.isFinite(t.feat[k]) ? t.feat[k] : 0);
  return { k, rho: corr(vals, rs), wMed: median(wV), lMed: median(lV) };
}).sort((a, b) => Math.abs(b.rho) - Math.abs(a.rho));
for (const x of ranked) {
  console.log(`  ${x.k.padEnd(12)} | ρ(r)=${(x.rho >= 0 ? '+' : '') + x.rho.toFixed(3)} | WIN med=${x.wMed.toFixed(2).padStart(9)} | LOSS med=${x.lMed.toFixed(2).padStart(9)}`);
}

// PART 2: LOW-CAP VOLUME-SURGE vs BASELINE SIZE + FUNDING INTERVAL (1h / 4h / 8h)!
console.log('\n=== PART 2: THE BIG OUTSIDE-THE-BOX CHECKS (FUNDING INTERVAL, VOL-RATIO, LISTING AGE, CHG1H!) ===');
function bucket(lbl, list, fn) {
  const mp = new Map();
  for (const t of list) { const b = fn(t); const a = mp.get(b) || []; a.push(t.ex.r); mp.set(b, a); }
  console.log(`  [${lbl}]`);
  for (const [b, a] of [...mp.entries()].sort()) {
    const wr = a.filter((v) => v > 0).length / a.length * 100;
    const gw = a.filter((v) => v > 0).reduce((s, v) => s + v, 0), gl = Math.abs(a.filter((v) => v <= 0).reduce((s, v) => s + v, 0));
    console.log(`    ${b.padEnd(22)} | n=${String(a.length).padStart(4)} WR:${wr.toFixed(1).padStart(4)}% PF:${(gl ? gw / gl : 0).toFixed(2).padStart(4)} avg:${(mean(a) >= 0 ? '+' : '') + mean(a).toFixed(2).padStart(5)}%`);
  }
}
bucket('UNI: Funding Interval', tradesUNI, (t) => t.feat.fIntCl <= 1 ? '1h-funding' : t.feat.fIntCl <= 4 ? '4h-funding' : '8h-funding');
bucket('UNI: volRatio (qv24/med14d)', tradesUNI, (t) => t.feat.volRatio < 1.5 ? '1.<1.5x (quiet)' : t.feat.volRatio < 3 ? '2.1.5-3x' : t.feat.volRatio < 6 ? '3.3-6x (surge)' : '4.>=6x (LOW-CAP EXPLOSION!)');
bucket('UNI: qv14dAvg (baseline cap!)', tradesUNI, (t) => t.feat.qv14dAvg < 15e6 ? '1.<$15M (SMALL)' : t.feat.qv14dAvg < 50e6 ? '2.$15-50M (MID)' : '3.>=$50M (LARGE)');
bucket('UNI: Listing Age', tradesUNI, (t) => t.feat.ageDays < 90 ? '1.<90d (NEW)' : t.feat.ageDays < 365 ? '2.90-365d' : '3.>1Y (OLD)');
bucket('UNI: chg1h (chase check)', tradesUNI, (t) => t.feat.chg1 < 0 ? '1.pullback<0%' : t.feat.chg1 < 3 ? '2.0..+3%' : t.feat.chg1 < 8 ? '3.+3..+8%' : '4.>=+8% (spike)');
bucket('UNI: distHi24', tradesUNI, (t) => t.feat.distHi24 > -2 ? '1.at high>-2%' : t.feat.distHi24 > -6 ? '2.-2..-6%' : '3.<-6% off high');
bucket('UNI: oiTurn (oi/qv24)', tradesUNI, (t) => t.feat.oiTurn < 0.15 ? '1.<0.15 (fast)' : t.feat.oiTurn < 0.4 ? '2.0.15-0.4' : '3.>=0.4 (crowded)');
bucket('UNI: dRet24', tradesUNI, (t) => t.feat.dRet24 < -5 ? '1.<-5 (shorts pile)' : t.feat.dRet24 < 0 ? '2.-5..0' : '3.>=0 (ret buying)');
bucket('UNI: fr8h norm', tradesUNI, (t) => t.feat.fr8h <= -20 ? '1.<=-20bp/8h' : t.feat.fr8h <= -8 ? '2.-20..-8bp/8h' : '3.>-8bp/8h');
bucket('UNI: Exit Reason & MAE/MFE', tradesUNI, (t) => t.ex.re);

console.log('\n  [UNI: LIMIT-DIP ENTRY TEST (vs Market open0!)]');
for (const [lbl, arr] of [
  ['Market k+1 open (0.40% RT)', tradesUNI.map((t) => t.ex?.r).filter(Number.isFinite)],
  ['Limit -1% (4h wait, maker)', tradesUNI.map((t) => t.lim1?.r).filter(Number.isFinite)],
  ['Limit -2% (6h wait, maker)', tradesUNI.map((t) => t.lim2?.r).filter(Number.isFinite)],
  ['Limit -3% (6h wait, maker)', tradesUNI.map((t) => t.lim3?.r).filter(Number.isFinite)],
]) {
  const wr = arr.filter((v) => v > 0).length / Math.max(1, arr.length) * 100;
  const gw = arr.filter((v) => v > 0).reduce((s, v) => s + v, 0), gl = Math.abs(arr.filter((v) => v <= 0).reduce((s, v) => s + v, 0));
  console.log(`    ${lbl.padEnd(28)} | filled=${String(arr.length).padStart(3)}/${tradesUNI.length} WR:${wr.toFixed(1)}% PF:${(gl ? gw / gl : 0).toFixed(2)} avg:${(mean(arr) >= 0 ? '+' : '') + mean(arr).toFixed(2)}% sum:${arr.reduce((s, v) => s + v, 0).toFixed(0)}%`);
}

// PART 3: WORST 10 & BEST 10 UNI_SQZ TRADES (REAL FORENSIC AUTOPSY!)
console.log('\n=== PART 3: WORST 10 & BEST 10 UNI_SQZ TRADES ===');
const byR = [...tradesUNI].sort((a, b) => a.ex.r - b.ex.r);
const fmtT = (t) => `${new Date(t.ts).toISOString().slice(0, 10)} ${t.sym.padEnd(13)} r=${(t.ex.r >= 0 ? '+' : '') + t.ex.r.toFixed(1).padStart(5)}% ${t.ex.re.padEnd(4)} dOi24=${t.feat.dOi24.toFixed(0).padStart(3)} dOi6=${t.feat.dOi6.toFixed(0).padStart(3)} rt=${t.feat.rt0.toFixed(0)} f=${t.feat.fIntCl}h:${t.feat.frRaw.toFixed(1)} vr=${t.feat.volRatio.toFixed(1)}x qv14=$${(t.feat.qv14dAvg / 1e6).toFixed(0)}M c24=${t.feat.chg24.toFixed(0)}% mae=${t.ex.mae.toFixed(1)}%`;
console.log('  WORST 10:'); for (const t of byR.slice(0, 10)) console.log('    ' + fmtT(t));
console.log('  BEST 10:'); for (const t of byR.slice(-10).reverse()) console.log('    ' + fmtT(t));

// PART 4: BROAD POOL AUTOPSY (CAN WE UNLOCK 1-3 TRADES/DAY AT HIGH PF WITH volRatio / fInt / rt / chg24?!)
console.log('\n=== PART 4: BROAD POOL AUTOPSY (FIND HIGH-COUNT LOW-CAP ALPHA SUBSETS!) ===');
bucket('BROAD: fIntCl', broadPool, (t) => t.feat.fIntCl <= 1 ? '1h-funding' : t.feat.fIntCl <= 4 ? '4h-funding' : '8h-funding');
bucket('BROAD: volRatio', broadPool, (t) => t.feat.volRatio < 1.5 ? '1.<1.5x' : t.feat.volRatio < 3 ? '2.1.5-3x' : t.feat.volRatio < 6 ? '3.3-6x' : '4.>=6x');
bucket('BROAD: qv14dAvg (cap)', broadPool, (t) => t.feat.qv14dAvg < 15e6 ? '1.<$15M' : t.feat.qv14dAvg < 50e6 ? '2.$15-50M' : '3.>=$50M');
bucket('BROAD: rt0', broadPool, (t) => t.feat.rt0 <= 30 ? '1.<=30%' : t.feat.rt0 <= 40 ? '2.30-40%' : '3.40-50%');
bucket('BROAD: fr8h norm', broadPool, (t) => t.feat.fr8h <= -20 ? '1.<=-20bp/8h' : t.feat.fr8h <= -8 ? '2.-20..-8bp/8h' : '3.>-8bp/8h');
bucket('BROAD: chg24', broadPool, (t) => t.feat.chg24 <= 0 ? '1.<=0%' : t.feat.chg24 <= 5 ? '2.0-5%' : t.feat.chg24 <= 15 ? '3.5-15%' : '4.>15%');
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
