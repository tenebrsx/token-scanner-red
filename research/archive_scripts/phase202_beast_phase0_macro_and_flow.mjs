/**
 * PHASE 202 — BEAST INDICATOR SYSTEM PHASE 0 (HONEST MACRO, DVOL, DXY, 10Y, STABLES, FLOW & FHI96 1m PARITY)
 *
 * Tests EVERY untouched cached indicator honestly across 2021–23 vs 2024–26 (Simpson's Paradox check!):
 *   Part A: l10 Top-10 Majors (2021–2026) — exact hourly Spot vs Perp CVD divergence ("Ghost Pump" & "Spot Accum")
 *           + Perp-Index Premium extremes across 4h/24h/48h/72h, BOTH LONG and SHORT, real funding + 0.20% RT + 2% SL
 *   Part B: 18M real OI/retail/funding + Overcrowding score on FHI96 bear-weather shorts + UNI_dR0/S3_WF/PD_dR0
 *           + EXACT Binance 1m intrabar wick parity (SL before TP) on FHI96!
 *   Part C: 6Y 695c Simpson's-safe Macro Check (DVOL, DXY 20d, DGS10 20d, Stables 30d, BTC<50d, ALT_BEAR>=60%)
 *           on S3_WF and FHI96_dt14_b>0 (checks 2021–23 vs 2024–26 separately!).
 *
 * ZERO edits to any live or locked file.
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000, WEEK = 7 * DAY;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const FDATA = path.join(CACHE, 'frontier_data');
const A1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const UNSEEN_KL = path.join(CACHE, 'unseen_2025_2026_listings/klines1h');
const UNSEEN_F = path.join(CACHE, 'unseen_2025_2026_listings/funding');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const d18Start = Date.UTC(2025, 6, 1), d18End = Date.UTC(2026, 11, 25);
const PRE_H = 70 * 24;
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 200;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tStat = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dayKeyLag1 = (ts) => new Date(ts - DAY).toISOString().slice(0, 10);
const half18 = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
async function readText(fp) { try { return await fs.readFile(fp, 'utf8'); } catch { return ''; } }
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
function fundSumBetween(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[upperBound(fp.ts, e)] - fp.pref[upperBound(fp.ts, s)]; }
function fundStats7d(fp, ts) {
  const i0 = upperBound(fp.ts, ts - WEEK), i1 = upperBound(fp.ts, ts);
  if (i1 - i0 < 5) return { meanBps: NaN, curBps: NaN, zBps: NaN };
  const vals = [];
  for (let i = i0; i < i1; i++) vals.push((fp.pref[i + 1] - fp.pref[i]) * 10000);
  const mu = mean(vals), sd = std(vals), cur = vals[vals.length - 1];
  return { meanBps: mu, curBps: cur, zBps: sd > 0.05 ? (cur - mu) / sd : 0 };
}

// ---------- Load strictly lag-1d Macro Series ----------
function makeDayLookup(pairs) {
  pairs.sort((a, b) => a[0].localeCompare(b[0]));
  const memo = new Map();
  return (ts, backDays = 0) => {
    const dk = new Date(ts - (1 + backDays) * DAY).toISOString().slice(0, 10);
    if (memo.has(dk)) return memo.get(dk);
    let lo = 0, hi = pairs.length - 1, ans = NaN;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (pairs[m][0] <= dk) { ans = pairs[m][1]; lo = m + 1; } else hi = m - 1; }
    memo.set(dk, ans); return ans;
  };
}
const parseFred = (txt) => txt.split('\n').slice(1).map((l) => { const [d, v] = l.trim().split(','); return [d, +v]; }).filter(([d, v]) => d && Number.isFinite(v) && v > 0);
const parseJsonDay = (arr, idx) => (arr || []).map((r) => [new Date(+r[0]).toISOString().slice(0, 10), +r[idx]]).filter(([, v]) => Number.isFinite(v) && v > 0);

const dvolAt = makeDayLookup(parseJsonDay(await readJson(path.join(FDATA, 'dvol_BTC.json')), 4));
const dvolEthAt = makeDayLookup(parseJsonDay(await readJson(path.join(FDATA, 'dvol_ETH.json')), 4));
const stablesAt = makeDayLookup(parseJsonDay(await readJson(path.join(FDATA, 'defillama_stables.json')), 1));
const fngAt = makeDayLookup(parseJsonDay(await readJson(path.join(FDATA, 'fng.json')), 1));
const dxyAt = makeDayLookup(parseFred(await readText(path.join(FDATA, 'fred_DTWEXBGS.csv'))));
const dgs10At = makeDayLookup(parseFred(await readText(path.join(FDATA, 'fred_DGS10.csv'))));
const vixAt = makeDayLookup(parseFred(await readText(path.join(FDATA, 'fred_VIXCLS.csv'))));

function macroAt(ts) {
  const dv = dvolAt(ts), dv5 = dvolAt(ts, 5), dvChg5 = Number.isFinite(dv) && Number.isFinite(dv5) ? dv - dv5 : NaN;
  const st0 = stablesAt(ts), st30 = stablesAt(ts, 30), stChg30 = st0 > 0 && st30 > 0 ? (st0 - st30) / st30 * 100 : NaN;
  const dx0 = dxyAt(ts), dx20 = dxyAt(ts, 20), dxChg20 = dx0 > 0 && dx20 > 0 ? (dx0 - dx20) / dx20 * 100 : NaN;
  const y0 = dgs10At(ts), y20 = dgs10At(ts, 20), yChg20 = Number.isFinite(y0) && Number.isFinite(y20) ? y0 - y20 : NaN;
  return { dvol: dv, dvolChg5: dvChg5, stChg30, dxyChg20: dxChg20, y10Chg20: yChg20, fng: fngAt(ts), vix: vixAt(ts), dvolEth: dvolEthAt(ts) };
}

function runDir(kl, fp, eIdx, eTs, ePx, dir, maxH, slF, tpF, { slSlip = 0.02, rtFee = 0.40 } = {}) {
  if (eIdx < 0 || eIdx + maxH >= kl.length || !(ePx > 0)) return null;
  const isS = dir < 0;
  const sl = slF > 0 ? (isS ? ePx * (1 + slF) : ePx * (1 - slF)) : (isS ? Infinity : -Infinity);
  const tp = tpF > 0 ? (isS ? ePx * (1 - tpF) : ePx * (1 + tpF)) : 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) return null;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    if (isS ? h >= sl : l <= sl) {
      const xp = isS ? Math.max(sl, o) * (1 + slSlip) : Math.min(sl, o) * (1 - slSlip);
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts) * 100;
      const pxR = isS ? (ePx - xp) / ePx * 100 : (xp - ePx) / ePx * 100;
      return { r: Math.max(-100, pxR + fAcc - rtFee), exitTs: bts + HOUR, re: 'SL', slF, tpF, maxH, dir, entryTs: eTs, ePx };
    }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) {
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts) * 100;
      return { r: tpF * 100 + fAcc - rtFee, exitTs: bts + HOUR, re: 'TP', slF, tpF, maxH, dir, entryTs: eTs, ePx };
    }
    if (f + 1 === maxH) {
      const fAcc = (isS ? 1 : -1) * fundSumBetween(fp, eTs, bts + HOUR) * 100;
      const pxR = isS ? (ePx - c) / ePx * 100 : (c - ePx) / ePx * 100;
      return { r: Math.max(-100, pxR + fAcc - rtFee), exitTs: bts + HOUR, re: 'TIME', slF, tpF, maxH, dir, entryTs: eTs, ePx };
    }
  }
  return null;
}

const t0 = Date.now();

// ==================== PART A: TOP-10 MAJORS HOURLY SPOT vs PERP FLOW & PREMIUM (2021–2026) ====================
console.log('=== PART A: TOP-10 MAJORS HOURLY SPOT-vs-PERP FLOW & PREMIUM (2021–2026, 0.20% RT + 2% SL + FUNDING) ===');
const l10Syms = (await fs.readdir(path.join(FDATA, 'l10_perp_flow_1h'))).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).sort();
const A = {};
const addA = (id, ts, obj, lm) => { if (!obj || ts - (lm[id] || 0) < DAY) return; lm[id] = ts; (A[id] ||= []).push({ ts, yr: new Date(ts).getUTCFullYear(), wk: Math.floor(ts / WEEK), r: obj.r }); };
for (const sym of l10Syms) {
  const [pf, sf, pr, rf] = await Promise.all([
    readJson(path.join(FDATA, 'l10_perp_flow_1h', `${sym}.json`)),
    readJson(path.join(FDATA, 'l10_spot_flow_1h', `${sym}.json`)),
    readJson(path.join(FDATA, 'l10_premium_1h', `${sym}.json`)),
    readJson(path.join(FDIR, `${sym}.json`)),
  ]);
  if (!Array.isArray(pf) || !Array.isArray(sf) || !Array.isArray(pr)) continue;
  const sMap = new Map(); for (const r of sf) sMap.set(+r[0], r);
  const pMap = new Map(); for (const r of pr) pMap.set(+r[0], +r[4]);
  const fp = buildFundPrefix(parseFund(rf));
  const n = pf.length;
  const pDelta = new Float64Array(n + 1), pQv = new Float64Array(n + 1);
  const sDelta = new Float64Array(n + 1), sQv = new Float64Array(n + 1);
  const kl = pf.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4]]);
  for (let i = 0; i < n; i++) {
    const pq = +pf[i][6] || 0, ptb = +pf[i][9] || 0;
    pDelta[i + 1] = pDelta[i] + (2 * ptb - pq); pQv[i + 1] = pQv[i] + pq;
    const sr = sMap.get(+pf[i][0]);
    const sq = sr ? (+sr[6] || 0) : 0, stb = sr ? (+sr[9] || 0) : 0;
    sDelta[i + 1] = sDelta[i] + (2 * stb - sq); sQv[i + 1] = sQv[i] + sq;
  }
  const lm = {};
  for (let k = 24; k < n - 75; k++) {
    const ts = kl[k][0], c = kl[k][4], c24 = kl[k - 24][4];
    if (!(c > 0 && c24 > 0) || ts < s6Start || ts > s6End) continue;
    const ch24 = (c - c24) / c24 * 100;
    const pCvd24 = (pQv[k + 1] - pQv[k - 23]) > 0 ? (pDelta[k + 1] - pDelta[k - 23]) / (pQv[k + 1] - pQv[k - 23]) * 100 : NaN;
    const sCvd24 = (sQv[k + 1] - sQv[k - 23]) > 0 ? (sDelta[k + 1] - sDelta[k - 23]) / (sQv[k + 1] - sQv[k - 23]) * 100 : NaN;
    const premBps = pMap.has(ts) ? pMap.get(ts) * 10000 : NaN;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
    const run = (dir, h) => runDir(kl, fp, k + 1, eb[0], eb[1], dir, h, 0.08, 0, { rtFee: 0.20, slSlip: 0.02 });
    const runNoSl = (dir, h) => runDir(kl, fp, k + 1, eb[0], eb[1], dir, h, 0, 0, { rtFee: 0.20 });

    // Random major baselines
    addA('BASE_L_48h', ts, runNoSl(1, 48), lm);
    addA('BASE_S_48h', ts, runNoSl(-1, 48), lm);
    // Ghost Pump: perp buying >= +2% CVD while spot selling <= -2% CVD on green 24h!
    if (pCvd24 >= 2 && sCvd24 <= -2 && ch24 > 0) {
      addA('GHOST_SHORT_24h', ts, run(-1, 24), lm);
      addA('GHOST_SHORT_72h', ts, run(-1, 72), lm);
      addA('GHOST_LONG_48h', ts, run(1, 48), lm);
    }
    // Spot Accumulation: spot buying >= +2% CVD while perp selling <= -2% CVD!
    if (sCvd24 >= 2 && pCvd24 <= -2) {
      addA('SPOTACC_LONG_24h', ts, run(1, 24), lm);
      addA('SPOTACC_LONG_48h', ts, run(1, 48), lm);
      addA('SPOTACC_LONG_72h', ts, run(1, 72), lm);
      addA('SPOTACC_SHORT_48h', ts, run(-1, 48), lm);
    }
    // Both Spot & Perp buying strong
    if (sCvd24 >= 4 && pCvd24 >= 4) {
      addA('SYNC_BUY_L_48h', ts, run(1, 48), lm);
      addA('SYNC_BUY_S_48h', ts, run(-1, 48), lm);
    }
    // Both selling strong
    if (sCvd24 <= -4 && pCvd24 <= -4) {
      addA('SYNC_SELL_S_48h', ts, run(-1, 48), lm);
      addA('SYNC_SELL_L_48h', ts, run(1, 48), lm);
    }
    // Perp-Spot Premium extremes!
    if (Number.isFinite(premBps) && premBps <= -10) {
      addA('PREM<=-10_L_48h', ts, run(1, 48), lm);
      addA('PREM<=-10_L_72h', ts, run(1, 72), lm);
      addA('PREM<=-10_S_48h', ts, run(-1, 48), lm);
    }
    if (Number.isFinite(premBps) && premBps >= 10) {
      addA('PREM>=+10_S_48h', ts, run(-1, 48), lm);
      addA('PREM>=+10_S_72h', ts, run(-1, 72), lm);
      addA('PREM>=+10_L_48h', ts, run(1, 48), lm);
    }
    // Joint: discount premium + spot buying
    if (Number.isFinite(premBps) && premBps <= -5 && sCvd24 >= 1) {
      addA('DISC+SPOT_L_48h', ts, run(1, 48), lm);
      addA('DISC+SPOT_L_72h', ts, run(1, 72), lm);
    }
  }
}
for (const k of Object.keys(A).sort()) {
  const s = A[k], rs = s.map((x) => x.r), wr = rs.filter((r) => r > 0).length / rs.length * 100;
  const e1 = s.filter((x) => x.yr <= 2023).map((x) => x.r), e2 = s.filter((x) => x.yr >= 2024).map((x) => x.r);
  const byW = new Map(); for (const x of s) (byW.get(x.wk) || byW.set(x.wk, []).get(x.wk)).push(x.r);
  const tW = tStat([...byW.values()].map(mean));
  console.log(`  ${k.padEnd(20)} | n=${String(s.length).padStart(5)} WR:${wr.toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% tW=${tW.toFixed(2)} | 21-23:${mean(e1).toFixed(2)}% 24-26:${mean(e2).toFixed(2)}%`);
}

// ==================== PART B: 18M REAL OI/RETAIL/FUNDING + OVERCROWDING + 1m PARITY ON FHI96 ====================
console.log('\n=== PART B: 18M REAL OI/RETAIL/FUNDING + OVERCROWDING + EXACT 1m PARITY ON FHI96 ===');
const sSet18 = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet18.add(s); }
const agg1h = (kl) => {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};
const cbs18 = new Map(), loaded18 = [];
let btc18Px = new Map();
const syms18 = [...sSet18].sort();
for (let i = 0; i < syms18.length; i += 30) {
  const ch = await Promise.all(syms18.slice(i, i + 30).map(async (sym) => {
    const klArr = [], oi = {}, rt = {};
    for (const [v, ms] of VAULTS) { const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]); if (Array.isArray(k)) klArr.push(...k); if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map(); for (const r of kl) px.set(r[0], r[4]);
    const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
    return { sym, kl, oi, rt, fl, fp: buildFundPrefix(fl), px };
  }));
  for (const c of ch) if (c) { loaded18.push(c); cbs18.set(c.sym, c); if (c.sym === 'BTCUSDT') btc18Px = c.px; }
}
// Build causal 30d alt bear breadth on 18M
const alt18 = new Map();
for (const c of loaded18) if (c.sym !== 'BTCUSDT') for (let k = 720; k < c.kl.length; k++) {
  const ts = c.kl[k][0]; if (ts < d18Start || ts > d18End) continue;
  const p30 = c.px.get(ts - 30 * DAY); if (!(p30 > 0)) continue;
  const b = alt18.get(ts) || { n: 0, dn: 0 }; b.n++; if (c.kl[k][4] < p30) b.dn++; alt18.set(ts, b);
}
const ab18At = (ts) => { const b = alt18.get(ts); return b && b.n >= 20 ? b.dn / b.n * 100 : NaN; };
const btc18Kl = cbs18.get('BTCUSDT').kl, btc18Sma50 = new Map();
for (let k = 1200; k < btc18Kl.length; k++) { let s = 0; for (let j = k - 1199; j <= k; j++) s += btc18Kl[j][4]; btc18Sma50.set(btc18Kl[k][0], s / 1200); }
const dOiFn = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;

const fhiEv = [];
for (const coin of loaded18) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, oi, rt, fl, fp, px } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  let last = 0;
  for (let k = 96; k < n - 80; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], c = kl[k][4];
    if (ts < d18Start || ts > d18End || !(c > 0 && o > 0) || ts - last < DAY) continue;
    const qv = qvP[k + 1] - qvP[k + 1 - 24]; if (qv < 10e6) continue;
    const b0 = btc18Px.get(ts), b24 = btc18Px.get(ts - DAY), b50 = btc18Sma50.get(ts);
    if (!(b0 > 0 && b24 > 0 && (b0 - b24) / b24 > 0)) continue;
    const p7 = px.get(ts - WEEK), p14 = px.get(ts - 14 * DAY);
    if (!(p7 > 0 && c <= p7 && p14 > 0 && c <= p14)) continue;
    let hi96 = 0; for (let j = k - 96; j < k; j++) if (kl[j][2] > hi96) hi96 = kl[j][2];
    if (!(h > hi96 && c < hi96 && c < o)) continue;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
    const ex = runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.25, 0.20);
    if (!ex) continue;
    const mTs = ts - HOUR, pM = px.get(mTs) || c;
    const do24 = dOiFn(+oi[mTs], +oi[mTs - DAY], pM, px.get(mTs - DAY));
    const r0 = +rt[mTs] || 0, r24 = +rt[mTs - DAY] || 0, dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN;
    const fs = fundStats7d(fp, ts);
    const mc = macroAt(ts), ab = ab18At(ts);
    last = ts;
    fhiEv.push({ sym, ts, half: half18(ts), wk: Math.floor(ts / WEEK), qv, ex, do24, dr24, r0, frBps: fs.curBps, frZ: fs.zBps, bBear: Number.isFinite(b50) && b0 < b50, ab60: Number.isFinite(ab) && ab >= 60, ...mc });
  }
}
const showSlice = (nm, arr) => {
  if (arr.length < 15) return;
  const rs = arr.map((x) => x.ex.r), wr = rs.filter((r) => r > 0).length / rs.length * 100;
  const byW = new Map(); for (const x of arr) (byW.get(x.wk) || byW.set(x.wk, []).get(x.wk)).push(x.ex.r);
  const hs = ['H2_25', 'H1_26', 'H2_26'].filter((hh) => { const s = arr.filter((x) => x.half === hh); return s.length > 0 && mean(s.map((x) => x.ex.r)) > 0; }).length;
  console.log(`  ${nm.padEnd(26)} | n=${String(arr.length).padStart(4)} WR:${wr.toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% tW=${tStat([...byW.values()].map(mean)).toFixed(2)} [${hs}/3]`);
};
showSlice('FHI96_dt14_b>0 ALL (18M)', fhiEv);
showSlice('  + BTC<50d & ALT>=60%', fhiEv.filter((x) => x.bBear && x.ab60));
showSlice('  + dRet24 < 0', fhiEv.filter((x) => Number.isFinite(x.dr24) && x.dr24 < 0));
showSlice('  + dRet24 >= 0', fhiEv.filter((x) => Number.isFinite(x.dr24) && x.dr24 >= 0));
showSlice('  + fr >= 0bp', fhiEv.filter((x) => Number.isFinite(x.frBps) && x.frBps >= 0));
showSlice('  + fr < 0bp', fhiEv.filter((x) => Number.isFinite(x.frBps) && x.frBps < 0));
showSlice('  + frZ >= 0.5 (overcrowd)', fhiEv.filter((x) => Number.isFinite(x.frZ) && x.frZ >= 0.5));
showSlice('  + frZ < -0.5 (squeezed)', fhiEv.filter((x) => Number.isFinite(x.frZ) && x.frZ < -0.5));
showSlice('  + dOi24 >= 0', fhiEv.filter((x) => Number.isFinite(x.do24) && x.do24 >= 0));
showSlice('  + dOi24 < 0', fhiEv.filter((x) => Number.isFinite(x.do24) && x.do24 < 0));
showSlice('  + DVOL >= 50', fhiEv.filter((x) => x.dvol >= 50));
showSlice('  + DVOL < 50', fhiEv.filter((x) => x.dvol < 50));
showSlice('  + Stables30d <= 2%', fhiEv.filter((x) => x.stChg30 <= 2));
showSlice('  + Stables30d > 2%', fhiEv.filter((x) => x.stChg30 > 2));
showSlice('  + DXY20d > 0 (strong $)', fhiEv.filter((x) => x.dxyChg20 > 0));
showSlice('  + DXY20d <= 0 (weak $)', fhiEv.filter((x) => x.dxyChg20 <= 0));

// Exact 1m intrabar wick parity on FHI96_dt14_b>0 (streaming, zero OOM!)
async function loadMonth1m(sym, ym) {
  if (ym >= '2025-07' && ym <= '2025-12') return (await readGzJson(path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', ym, `${sym}.json.gz`))) || [];
  if (ym >= '2026-01' && ym <= '2026-06') return (await readGzJson(path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', ym, `${sym}.json.gz`))) || [];
  const parts = [];
  for (const [v, sub] of [['token_scanner_90d_oos', 'chunks_1m'], ['token_scanner_90d', 'chunks_v2']])
    for (const c of ['c1', 'c2', 'c3']) { const a = await readJson(path.join(CACHE, v, sub, c, `${sym}.json`)); if (Array.isArray(a)) parts.push(...a); }
  return parts.sort((x, y) => +x[0] - +y[0]);
}
const fhiBear = fhiEv.filter((x) => x.bBear && x.ab60);
const bySM = new Map();
for (const ev of fhiBear) { const d = new Date(ev.ex.entryTs), ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; (bySM.get(`${ev.sym}:${ym}`) || bySM.set(`${ev.sym}:${ym}`, []).get(`${ev.sym}:${ym}`)).push(ev); }
let pt = 0, pm = 0, nSl = 0, sN = 0, s1h = 0, s1m = 0, miss = 0;
for (const [key, list] of bySM.entries()) {
  const [sym, ym] = key.split(':'), coin = cbs18.get(sym); if (!coin) continue;
  const nd = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 1)), nYm = `${nd.getUTCFullYear()}-${String(nd.getUTCMonth() + 1).padStart(2, '0')}`;
  const m1 = await loadMonth1m(sym, ym);
  const allB = list.some((t) => t.ex.entryTs + 72 * HOUR >= nd.getTime()) ? m1.concat(await loadMonth1m(sym, nYm)) : m1;
  for (const t of list) {
    let lo = 0, hi = allB.length; while (lo < hi) { const m = (lo + hi) >> 1; if (+allB[m][0] < t.ex.entryTs) lo = m + 1; else hi = m; }
    const endTs = t.ex.entryTs + 72 * HOUR;
    if (lo >= allB.length || +allB[lo][0] >= endTs) { miss++; continue; }
    const ePx = +allB[lo][1], sl = ePx * 1.25, tp = ePx * 0.80;
    let re1 = 'TIME', r1 = 0, lastIdx = lo, cnt = 0;
    for (let i = lo; i < allB.length && +allB[i][0] < endTs; i++) {
      cnt++; lastIdx = i; const bts = +allB[i][0], o = +allB[i][1], h = +allB[i][2], l = +allB[i][3];
      if (h >= sl) { r1 = Math.max(-100, (ePx - Math.max(sl, o) * 1.02) / ePx * 100 + fundSumBetween(coin.fp, t.ex.entryTs, bts) * 100 - 0.40); re1 = 'SL'; break; }
      if (l <= tp) { r1 = 20 + fundSumBetween(coin.fp, t.ex.entryTs, bts) * 100 - 0.40; re1 = 'TP'; break; }
    }
    if (cnt < 30) { miss++; continue; }
    if (re1 === 'TIME') { const lb = allB[lastIdx]; r1 = Math.max(-100, (ePx - +lb[4]) / ePx * 100 + fundSumBetween(coin.fp, t.ex.entryTs, +lb[0] + 60_000) * 100 - 0.40); }
    pt++; if (re1 === t.ex.re) pm++; if (t.ex.re !== 'SL' && re1 === 'SL') nSl++; if (t.ex.re === 'SL' && re1 !== 'SL') sN++;
    s1h += t.ex.r; s1m += r1;
  }
}
console.log(`  1m FHI96_BEAR: match=${pm}/${pt} (miss=${miss}) nonSL→SL=${nSl} SL→nonSL=${sN} avg1h=${(s1h / Math.max(1, pt)).toFixed(2)}% avg1m=${(s1m / Math.max(1, pt)).toFixed(2)}% Δ=${((s1m - s1h) / Math.max(1, pt)).toFixed(2)}%`);

// ==================== PART C: 6Y 695c SIMPSON'S-SAFE MACRO CHECK ON S3_WF & FHI96 ====================
console.log('\n=== PART C: 6Y 695c MACRO CHECK (DVOL, DXY, 10Y, STABLES — 2021–23 vs 2024–26!) ===');
const unseenSet = new Set();
for (const f of await fs.readdir(UNSEEN_KL)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) unseenSet.add(s); }
const uSet = new Set(['BTCUSDT', ...unseenSet]);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();

async function loadCoin6y(sym, extraBackH = 400) {
  const mp = new Map();
  const [arch, un, ...vks] = await Promise.all([
    readJson(path.join(A1H, `${sym}.json`)),
    unseenSet.has(sym) ? readJson(path.join(UNSEEN_KL, `${sym}.json`)) : null,
    ...VAULTS.map(([v]) => readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`))),
  ]);
  for (const arr of [arch, un]) if (Array.isArray(arr)) for (const r of arr) { const ts = +r[0], c = +r[4], v = +r[5] || 0, qv = +r[7] || +r[6] || v * c; if (ts >= s6Start - extraBackH * HOUR && ts <= s6End + 120 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]); }
  for (const k of vks) if (Array.isArray(k)) for (const r of k) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (ts < s6Start - extraBackH * HOUR || ts > s6End + 120 * HOUR || !(c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
const btc6Kl = await loadCoin6y('BTCUSDT', PRE_H + 50), btcFS = s6Start - PRE_H * HOUR, bLen = PRE_H + TOTAL_H;
const btc6C = new Float64Array(bLen); for (const r of btc6Kl) { const i = Math.floor((r[0] - btcFS) / HOUR); if (i >= 0 && i < bLen) btc6C[i] = r[4]; }
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H);
for (let i = 0; i < uList.length; i += 30) {
  await Promise.all(uList.slice(i, i + 30).map(async (sym) => {
    if (sym === 'BTCUSDT') return; const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
    for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; }
  }));
}
const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };
const s3All = [], fhi6All = [];
for (let i = 0; i < uList.length; i += 25) {
  await Promise.all(uList.slice(i, i + 25).map(async (sym) => {
    if (sym === 'BTCUSDT') return; const kl = await loadCoin6y(sym); if (kl.length < 400) return;
    const fp = buildFundPrefix(parseFund((await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)))));
    const px = new Map(); for (const r of kl) px.set(r[0], r[4]);
    const n = kl.length, qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][5];
    let lS3 = 0, lF = 0;
    for (let k = 96; k < n - 80; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], c = kl[k][4];
      if (ts < s6Start || ts > s6End || !(c > 0 && o > 0)) continue;
      if (qvP[k + 1] - qvP[k + 1 - 24] < 10e6) continue;
      const bi = Math.floor((ts - btcFS) / HOUR); if (bi < 24 || bi >= bLen || !(btc6C[bi] > 0 && btc6C[bi - 24] > 0)) continue;
      const btc4 = (btc6C[bi] - btc6C[bi - 4]) / btc6C[bi - 4] * 100, btc24 = (btc6C[bi] - btc6C[bi - 24]) / btc6C[bi - 24] * 100;
      const p4 = px.get(ts - 4 * HOUR), p24 = px.get(ts - DAY), p7 = px.get(ts - WEEK), p14 = px.get(ts - 14 * DAY);
      const ch4 = p4 > 0 ? (c - p4) / p4 * 100 : NaN, ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
      if (ts - lS3 >= DAY && ch24 <= -20 && c > o && ch4 <= -4 && btc4 <= -1 && flAt(ts) >= 35) {
        let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
        const atr = Math.max(0.005, (as / 14) / c), ex = runDir(kl, fp, k + 1, eb[0], eb[1], 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65));
        if (ex) { lS3 = ts; s3All.push({ yr: new Date(ts).getUTCFullYear(), wk: Math.floor(ts / WEEK), r: ex.r, ...macroAt(ts) }); }
      }
      if (ts - lF >= DAY && btc24 > 0 && p7 > 0 && c <= p7 && p14 > 0 && c <= p14) {
        let hi96 = 0; for (let j = k - 96; j < k; j++) if (kl[j][2] > hi96) hi96 = kl[j][2];
        if (h > hi96 && c < hi96 && c < o) {
          const ex = runDir(kl, fp, k + 1, eb[0], eb[1], -1, 72, 0.25, 0.20);
          if (ex) { lF = ts; fhi6All.push({ yr: new Date(ts).getUTCFullYear(), wk: Math.floor(ts / WEEK), r: ex.r, ...macroAt(ts) }); }
        }
      }
    }
  }));
}
const MAC_SLICES = [
  ['ALL', () => true],
  ['DVOL >= 60', (x) => x.dvol >= 60],
  ['DVOL < 60', (x) => x.dvol < 60],
  ['DVOL 5d UP (> +3)', (x) => x.dvolChg5 > 3],
  ['DVOL 5d DN (<= 0)', (x) => x.dvolChg5 <= 0],
  ['Stables30d > +2%', (x) => x.stChg30 > 2],
  ['Stables30d <= +2%', (x) => x.stChg30 <= 2],
  ['Stables30d <= 0%', (x) => x.stChg30 <= 0],
  ['DXY20d > 0 (strong $)', (x) => x.dxyChg20 > 0],
  ['DXY20d <= 0 (weak $)', (x) => x.dxyChg20 <= 0],
  ['10Y 20d > +0.10', (x) => x.y10Chg20 > 0.10],
  ['10Y 20d <= 0', (x) => x.y10Chg20 <= 0],
  ['VIX >= 20', (x) => x.vix >= 20],
  ['VIX < 20', (x) => x.vix < 20],
];
for (const [nm, arr] of [['S3_WF (6Y 695c)', s3All], ['FHI96_dt14_b>0 (6Y 695c)', fhi6All]]) {
  console.log(`\n--- ${nm} (n=${arr.length}) ---`);
  for (const [sn, fn] of MAC_SLICES) {
    const s = arr.filter(fn); if (s.length < 25) continue;
    const rs = s.map((x) => x.r), e1 = s.filter((x) => x.yr <= 2023).map((x) => x.r), e2 = s.filter((x) => x.yr >= 2024).map((x) => x.r);
    const same = (e1.length && e2.length && Math.sign(mean(e1)) === Math.sign(mean(e2))) ? 'SAME' : 'FLIP';
    console.log(`  ${sn.padEnd(22)} | n=${String(s.length).padStart(4)} WR:${(rs.filter((r) => r > 0).length / rs.length * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% | 21-23:${e1.length ? mean(e1).toFixed(2) : '-'}% 24-26:${e2.length ? mean(e2).toFixed(2) : '-'}% [${same}]`);
  }
}
console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
