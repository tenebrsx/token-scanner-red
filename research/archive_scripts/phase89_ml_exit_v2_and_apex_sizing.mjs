/**
 * PHASE 89 — PROPER SPLIT `CAP` vs `FS` ML EXIT OPTIMIZER v2 + `APEX_V2` SIZING & FUND-BLEED PLATEAU
 *
 * Fixes ALL 3 flaws in phase86's first ML draft:
 *   1. Separate `CAP` vs `FS` models (never pool mean-reversion long panic w/ negative-funding short!)
 *   2. Train strictly on `2021–2024` WITH internal `2021–2022` vs `2023–2024` sign-stability check
 *      (ZERO peeking into `H1 2025` or `UNSEEN 223`!)
 *   3. Evaluate `CAP`-only exit, `FS`-only exit, combined exit, AND `SL`-hazard logistic classifier
 *      `P(hit SL before 48h | state_t)`, PLUS `G0 / G10 / G20`, `DD`, `SR`, `SL%`, `ex5C`, `ex%`!
 * Also verifies the `APEX_V2` (`CAP=5% / FS=5%`, `20s`, `<=1.0x`) plateau + `cumFundBleedCut 5%/8%`
 * across `2021–2024` (year-by-year), BLIND `H1 2025`, and BLIND `UNSEEN 223`!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

function rankArr(a) {
  const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
  const r = new Float64Array(a.length);
  for (let i = 0; i < idx.length; i++) {
    let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const rk = 0.5 * (i + j) + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = rk;
    i = j;
  }
  return r;
}
function spearman(x, y) {
  const n = x.length; if (n < 15) return 0;
  const rx = rankArr(x), ry = rankArr(y), mx = (n + 1) / 2;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - mx; num += a * b; dx += a * a; dy += b * b; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
}

const FEAT_NAMES = [
  'curR', 'mfe', 'mae', 'giveback', 'fracTime', 'mom4h', 'mom12h',
  'slLeftPct', 'slUsedFrac', 'chg24Entry', 'atrPct', 'fundBps0',
  'curFundDirBps', 'cumFundR', 'flushNow', 'dFlush', 'btcSinceDir', 'brNow'
];
const CHECKPOINTS_H = [4, 8, 12, 16, 20, 24, 30, 36, 42];

function extractTradePaths(kl, k, fi, fl, ePx, isS, sl, tp, ts, btcMap, flushAt, brAt, chg, atrPct, isCap, stepBars = 1) {
  const bars = [];
  let q = fi + 1, cf = 0, curFund = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
  const btc0 = btcMap.get(ts) || 0;
  for (let h = 1; h <= 48; h++) {
    const endIdx = k + h * stepBars;
    if (endIdx >= kl.length) break;
    let hi = -Infinity, lo = Infinity, op = +kl[k + (h - 1) * stepBars + 1][1], cl = +kl[endIdx][4];
    for (let j = k + (h - 1) * stepBars + 1; j <= endIdx; j++) {
      const bj = kl[j]; if (+bj[2] > hi) hi = +bj[2]; if (+bj[3] < lo) lo = +bj[3];
    }
    const bts = +kl[endIdx][0];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; curFund = fl[q].r; q++; }
    const bNow = btcMap.get(bts) || btc0;
    const btcRet = btc0 > 0 ? ((bNow - btc0) / btc0) * 100 : 0;
    bars.push({ h, o: op, hPx: hi, lPx: lo, c: cl, ts: bts, cf, curFund, fl: flushAt(bts), br: brAt(bts), btcDir: isS ? -btcRet : btcRet });
  }
  const slDistPct = (Math.abs(sl - ePx) / ePx) * 100;
  return { sym: '', ts, yr: new Date(ts).getUTCFullYear(), isS, isCap, ePx, sl, tp, slDistPct, bars, chg, atrPct, fundBps0: (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 1e4, flush0: flushAt(ts), br0: brAt(ts) };
}

function buildFeat(tr, hIdx, curR, mfe, mae, cumFundR) {
  const b = tr.bars[hIdx];
  const prev4 = hIdx >= 4 ? tr.bars[hIdx - 4].c : tr.ePx;
  const prev12 = hIdx >= 12 ? tr.bars[hIdx - 12].c : tr.ePx;
  const mom4h = prev4 > 0 ? (tr.isS ? (prev4 - b.c) / prev4 : (b.c - prev4) / prev4) * 100 : 0;
  const mom12h = prev12 > 0 ? (tr.isS ? (prev12 - b.c) / prev12 : (b.c - prev12) / prev12) * 100 : 0;
  const slLeftPct = tr.isS ? ((tr.sl - b.c) / tr.ePx) * 100 : ((b.c - tr.sl) / tr.ePx) * 100;
  const slUsedFrac = tr.slDistPct > 0 ? Math.max(0, Math.min(1, 1 - slLeftPct / tr.slDistPct)) : 0;
  return [
    curR, mfe, mae, mfe - curR, b.h / 48, mom4h, mom12h,
    slLeftPct, slUsedFrac, tr.chg, tr.atrPct, tr.fundBps0,
    (tr.isS ? b.curFund : -b.curFund) * 1e4, cumFundR,
    b.fl, b.fl - tr.flush0, b.btcDir, b.br
  ];
}

function simStatic(tr, gap = 0, rule = null, fundBleedCutPct = 0) {
  let sl = tr.sl, mfe = 0, mae = 0, beArmed = false;
  for (let i = 0; i < tr.bars.length; i++) {
    const b = tr.bars[i];
    const fav = tr.isS ? (tr.ePx - b.lPx) / tr.ePx * 100 : (b.hPx - tr.ePx) / tr.ePx * 100;
    const adv = tr.isS ? (b.hPx - tr.ePx) / tr.ePx * 100 : (tr.ePx - b.lPx) / tr.ePx * 100;
    if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
    if (tr.isS ? b.hPx >= sl : b.lPx <= sl) {
      const xp = tr.isS ? Math.max(sl, b.o) * (1 + (gap > 0 ? 0.5 + gap : 0.2) / 100) : Math.min(sl, b.o) * (1 - (gap > 0 ? 0.5 + gap : 0.2) / 100);
      const r = (tr.isS ? (tr.ePx - xp) / tr.ePx : (xp - tr.ePx) / tr.ePx) * 100 + (tr.isS ? b.cf : -b.cf) * 100 - (gap > 0 ? 0.50 : 0.12);
      return { r, exitTs: b.ts, reason: beArmed ? 'BE' : 'SL', mfe, mae };
    }
    if (tr.tp > 0 && b.hPx >= tr.tp) {
      return { r: 100 - b.cf * 100 - (gap > 0 ? 0.45 : 0.09), exitTs: b.ts, reason: 'TP100', mfe, mae };
    }
    const cumFundR = (tr.isS ? b.cf : -b.cf) * 100;
    const curR = (tr.isS ? (tr.ePx - b.c) / tr.ePx : (b.c - tr.ePx) / tr.ePx) * 100;
    if (fundBleedCutPct > 0 && !tr.isCap && cumFundR <= -fundBleedCutPct) {
      const r = curR + cumFundR - (gap > 0 ? 0.50 : 0.12);
      return { r, exitTs: b.ts, reason: 'FUND_CUT', mfe, mae };
    }
    if (rule) {
      const out = rule({ tr, b, i, curR, mfe, mae, cumFundR, sl });
      if (out === 'EXIT') {
        const r = curR + cumFundR - (gap > 0 ? 0.50 : 0.12);
        return { r, exitTs: b.ts, reason: 'RULE_EXIT', mfe, mae };
      }
      if (out === 'BE' && !beArmed) { sl = tr.ePx; beArmed = true; }
    }
    if (i === tr.bars.length - 1) {
      const r = curR + cumFundR - (gap > 0 ? 0.50 : 0.12);
      return { r, exitTs: b.ts, reason: 'TIME', mfe, mae };
    }
  }
  return { r: 0, exitTs: tr.ts, reason: 'EMPTY', mfe: 0, mae: 0 };
}

async function load1h(kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const fCnt = new Map(), gCnt = new Map(), tCnt = new Map(), loaded = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 150 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tCnt.set(ts, (tCnt.get(ts) || 0) + 1); if (chg > 0) gCnt.set(ts, (gCnt.get(ts) || 0) + 1); if (chg <= -8) fCnt.set(ts, (fCnt.get(ts) || 0) + 1); }
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) loaded.push(c);
  }
  const flushAt = (ts) => { const t = tCnt.get(ts) || 0; return t ? ((fCnt.get(ts) || 0) / t) * 100 : 0; };
  const brAt = (ts) => { const t = tCnt.get(ts) || 0; return t ? ((gCnt.get(ts) || 0) / t) * 100 : 50; };
  const btcMap = new Map((loaded.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
  const trs = [];
  for (const { sym, kl, fl } of loaded) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0;
    for (let k = 48; k < kl.length - 50; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcMap.get(ts) || 0, b24 = btcMap.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const l3 = Math.max(...slc.slice(-3).map((c) => c.high)), p3 = Math.max(...slc.slice(-6, -3).map((c) => c.high));
      const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: l3 > p3 && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 });
      const code = res.state?.code; if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP')) continue;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const atr1h = calcAtr(slc, 14) || ePx * 0.03, isS = code === 'FLIP_SHORT';
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr1h * 4)), sl = isS ? ePx + dist : ePx - dist, tp = !isS ? ePx * 2 : 0;
      const tr = extractTradePaths(kl, k, fi, fl, ePx, isS, sl, tp, ts, btcMap, flushAt, brAt, chg, (atr1h / ePx) * 50, !isS, 1);
      tr.sym = sym; tr.code = code; tr.qv = qv; tr.br = brAt(ts); tr.flushRate = flushAt(ts);
      trs.push(tr);
    }
  }
  trs.sort((a, b) => a.ts - b.ts);
  return trs;
}

async function loadH1_25() {
  const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025', 'zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025', 'zips'), months: ['2025-04', '2025-05', '2025-06'] }];
  const symMonths = new Map();
  for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!symMonths.has(m[1])) symMonths.set(m[1], []); symMonths.get(m[1]).push({ dir, mo: m[2] }); } }
  const syms = [...symMonths.keys()].filter((s) => symMonths.get(s).length >= 3).sort();
  const parseK = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], c = +p[4]; if (ts > 0 && c > 0) o.push([ts, +p[1], +p[2], +p[3], c, +p[5] || 0, +p[7] || 0, +p[9] || 0]); } return o; };
  const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; };
  const btcMap = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of parseK(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcMap.set(r[0], r[4]);
  const fCnt = new Map(), gCnt = new Map(), tCnt = new Map(), loaded = [];
  for (let i = 0; i < syms.length; i += 12) {
    const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => {
      let kl = [], fl = [];
      for (const { dir, mo } of symMonths.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); kl.push(...parseK(kc)); fl.push(...parseF(fc)); }
      kl.sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); if (kl.length < 300) return null;
      for (let k = 96; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 96][4]) / Math.max(1e-12, kl[k - 96][4]) * 100; tCnt.set(ts, (tCnt.get(ts) || 0) + 1); if (chg > 0) gCnt.set(ts, (gCnt.get(ts) || 0) + 1); if (chg <= -8) fCnt.set(ts, (fCnt.get(ts) || 0) + 1); }
      return { sym, kl, fl };
    }));
    for (const c of ch) if (c) loaded.push(c);
  }
  const flushAt = (ts) => { const t = tCnt.get(ts) || 0; return t ? ((fCnt.get(ts) || 0) / t) * 100 : 0; };
  const brAt = (ts) => { const t = tCnt.get(ts) || 0; return t ? ((gCnt.get(ts) || 0) / t) * 100 : 50; };
  const trs = [];
  for (const { sym, kl, fl } of loaded) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0;
    for (let k = 96; k < kl.length - 194; k++) {
      const r = kl[k], ts = r[0], cl = r[4], r24 = kl[k - 96][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 96]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5], takerBuy: b[7] }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcMap.get(ts) || 0, b24 = btcMap.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const l6 = Math.max(...slc.slice(-6).map(c=>c.high)), p6 = Math.max(...slc.slice(-12,-6).map(c=>c.high));
      const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: l6 > p6 && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 1.0, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 });
      const code = res.state?.code; if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP')) continue;
      const ePx = kl[k + 1][1]; if (!(ePx > 0)) continue;
      const atr = calcAtr(slc, 14) || ePx * 0.015, isS = code === 'FLIP_SHORT';
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 8)), sl = isS ? ePx + dist : ePx - dist, tp = !isS ? ePx * 2 : 0;
      const tr = extractTradePaths(kl, k, fi, fl, ePx, isS, sl, tp, ts, btcMap, flushAt, brAt, chg, (atr / ePx) * 100, !isS, 4);
      tr.sym = sym; tr.code = code; tr.qv = qv; tr.br = brAt(ts); tr.flushRate = flushAt(ts); tr.yr = ts < Date.UTC(2025, 3, 1) ? 'Q1' : 'Q2';
      trs.push(tr);
    }
  }
  trs.sort((a, b) => a.ts - b.ts);
  return trs;
}

function fitRidge(X, y, lambda = 400, featIdx = null) {
  const cols = featIdx || Array.from({ length: X[0].length }, (_, j) => j);
  const n = X.length, p = cols.length;
  const mu = cols.map((j) => mean(X.map((r) => r[j])));
  const sd = cols.map((j) => Math.max(1e-6, std(X.map((r) => r[j]))));
  const my = mean(y);
  const A = Array.from({ length: p }, () => new Float64Array(p));
  const b = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    const z = cols.map((j, c) => Math.max(-5, Math.min(5, (X[i][j] - mu[c]) / sd[c])));
    const yi = y[i] - my;
    for (let c = 0; c < p; c++) { b[c] += z[c] * yi; for (let k = c; k < p; k++) A[c][k] += z[c] * z[k]; }
  }
  for (let c = 0; c < p; c++) { A[c][c] += lambda; for (let k = 0; k < c; k++) A[c][k] = A[k][c]; }
  const aug = A.map((row, c) => [...row, b[c]]);
  for (let i = 0; i < p; i++) {
    let piv = i; for (let r = i + 1; r < p; r++) if (Math.abs(aug[r][i]) > Math.abs(aug[piv][i])) piv = r;
    [aug[i], aug[piv]] = [aug[piv], aug[i]];
    const d = aug[i][i] || 1e-9; for (let c = i; c <= p; c++) aug[i][c] /= d;
    for (let r = 0; r < p; r++) if (r !== i) { const f = aug[r][i]; for (let c = i; c <= p; c++) aug[r][c] -= f * aug[i][c]; }
  }
  const w = aug.map((row) => row[p]);
  return {
    cols, mu, sd, my, w,
    predict: (x) => my + cols.reduce((s, j, c) => s + Math.max(-5, Math.min(5, (x[j] - mu[c]) / sd[c])) * w[c], 0)
  };
}

// L2 Logistic Regression (predicting P(hit SL before 48h | state_t))
function fitLogistic(X, yBin, lambda = 100, iters = 30) {
  const n = X.length, p = X[0].length;
  const mu = Array.from({ length: p }, (_, j) => mean(X.map((r) => r[j])));
  const sd = Array.from({ length: p }, (_, j) => Math.max(1e-6, std(X.map((r) => r[j]))));
  const Z = X.map((row) => row.map((v, j) => Math.max(-5, Math.min(5, (v - mu[j]) / sd[j]))));
  const w = new Float64Array(p);
  let b0 = Math.log((mean(yBin) + 1e-4) / (1 - mean(yBin) + 1e-4));
  const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
  for (let it = 0; it < iters; it++) {
    const g = new Float64Array(p); let gb = 0;
    const H = Array.from({ length: p }, () => new Float64Array(p)); let hbb = 0;
    const hb = new Float64Array(p);
    for (let i = 0; i < n; i++) {
      let z = b0; for (let j = 0; j < p; j++) z += Z[i][j] * w[j];
      const pr = sig(z), err = pr - yBin[i], wt = Math.max(1e-4, pr * (1 - pr));
      gb += err; hbb += wt;
      for (let j = 0; j < p; j++) { g[j] += err * Z[i][j]; hb[j] += wt * Z[i][j]; for (let k = j; k < p; k++) H[j][k] += wt * Z[i][j] * Z[i][k]; }
    }
    for (let j = 0; j < p; j++) { g[j] += lambda * w[j]; H[j][j] += lambda; for (let k = 0; k < j; k++) H[j][k] = H[k][j]; }
    const aug = [...H.map((r, j) => [...r, hb[j], -g[j]]), [...hb, hbb + 1e-4, -gb]];
    const m = p + 1;
    for (let i = 0; i < m; i++) {
      let piv = i; for (let r = i + 1; r < m; r++) if (Math.abs(aug[r][i]) > Math.abs(aug[piv][i])) piv = r;
      [aug[i], aug[piv]] = [aug[piv], aug[i]];
      const d = aug[i][i] || 1e-9; for (let c = i; c <= m; c++) aug[i][c] /= d;
      for (let r = 0; r < m; r++) if (r !== i) { const f = aug[r][i]; for (let c = i; c <= m; c++) aug[r][c] -= f * aug[i][c]; }
    }
    for (let j = 0; j < p; j++) w[j] += aug[j][m];
    b0 += aug[p][m];
  }
  return { mu, sd, b0, w: [...w], predictProb: (x) => sig(b0 + x.reduce((s, v, j) => s + Math.max(-5, Math.min(5, (v - mu[j]) / sd[j])) * w[j], 0)) };
}

const [tr21, trH1, trNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  loadH1_25(),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'))
]);

function dedupTrs(trs) { const last = new Map(), out = []; for (const t of trs) { const k = `${t.code}:${t.sym}`; if (t.ts - (last.get(k) || 0) < 12 * HOUR_MS) continue; last.set(k, t.ts); out.push(t); } return out; }
function buildMatrix(trs, filterFn) {
  const X = [], y = [], ySl = [], yrs = [];
  for (const tr of dedupTrs(trs)) {
    if (!filterFn(tr)) continue;
    const baseOut = simStatic(tr, 0, null);
    const hitSl = baseOut.reason === 'SL' ? 1 : 0;
    let mfe = 0, mae = 0;
    for (let i = 0; i < tr.bars.length; i++) {
      const b = tr.bars[i];
      if (b.ts >= baseOut.exitTs) break;
      const fav = tr.isS ? (tr.ePx - b.lPx) / tr.ePx * 100 : (b.hPx - tr.ePx) / tr.ePx * 100;
      const adv = tr.isS ? (b.hPx - tr.ePx) / tr.ePx * 100 : (tr.ePx - b.lPx) / tr.ePx * 100;
      if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
      if (!CHECKPOINTS_H.includes(b.h)) continue;
      const curR = (tr.isS ? (tr.ePx - b.c) / tr.ePx : (b.c - tr.ePx) / tr.ePx) * 100;
      const cumFundR = (tr.isS ? b.cf : -b.cf) * 100;
      const exitNowR = curR + cumFundR - 0.12;
      X.push(buildFeat(tr, i, curR, mfe, mae, cumFundR));
      y.push(Math.max(-45, Math.min(60, baseOut.r - exitNowR)));
      ySl.push(hitSl);
      yrs.push(tr.yr);
    }
  }
  return { X, y, ySl, yrs };
}

// Build strictly separated CAP & FS matrices from 2021-2024 ONLY!
const capTr21 = buildMatrix(tr21, (t) => t.isCap && t.br < 55);
const capF50Tr21 = buildMatrix(tr21, (t) => t.isCap && t.br < 55 && t.flushRate >= 50);
const fsTr21 = buildMatrix(tr21, (t) => !t.isCap);
// Diagnostics on blind sets (READ-ONLY inspection of feature IC stability — NOT used in training!)
const capH1 = buildMatrix(trH1, (t) => t.isCap && t.br < 55);
const capNew = buildMatrix(trNew, (t) => t.isCap && t.br < 55);
const fsH1 = buildMatrix(trH1, (t) => !t.isCap);
const fsNew = buildMatrix(trNew, (t) => !t.isCap);

console.log(`ROWS (12h-dedup): CAP(br<55) 21-24=${capTr21.X.length} (meanRem=${mean(capTr21.y).toFixed(2)}%, sl=${(mean(capTr21.ySl)*100).toFixed(1)}%) | CAP(fl>=50)=${capF50Tr21.X.length} | FS 21-24=${fsTr21.X.length} (meanRem=${mean(fsTr21.y).toFixed(2)}%, sl=${(mean(fsTr21.ySl)*100).toFixed(1)}%)`);

// Internal 2021-2022 vs 2023-2024 sign-stable features (100% inside training set!)
function stableCols(mat) {
  const iA = [], iB = [];
  mat.yrs.forEach((yr, i) => (yr <= 2022 ? iA : iB).push(i));
  const keep = [];
  for (let j = 0; j < FEAT_NAMES.length; j++) {
    const rA = spearman(iA.map((i) => mat.X[i][j]), iA.map((i) => mat.y[i]));
    const rB = spearman(iB.map((i) => mat.X[i][j]), iB.map((i) => mat.y[i]));
    if (Math.sign(rA) === Math.sign(rB) && Math.min(Math.abs(rA), Math.abs(rB)) >= 0.03) keep.push(j);
  }
  return keep;
}
const capStable = stableCols(capTr21);
const fsStable = stableCols(fsTr21);
console.log(`\nCAP Feature IC (Spearman w/ remR) | train-stable: ${capStable.map((j) => FEAT_NAMES[j]).join(', ')}`);
FEAT_NAMES.forEach((nm, j) => {
  const r1 = spearman(capTr21.X.map(r=>r[j]), capTr21.y), r2 = spearman(capH1.X.map(r=>r[j]), capH1.y), r3 = spearman(capNew.X.map(r=>r[j]), capNew.y);
  if (Math.abs(r1) >= 0.05 || Math.abs(r2) >= 0.08) console.log(`  CAP ${nm.padEnd(14)}: 21-24 ${r1>=0?'+':''}${r1.toFixed(3)} | H1 ${r2>=0?'+':''}${r2.toFixed(3)} | New ${r3>=0?'+':''}${r3.toFixed(3)}`);
});
console.log(`\nFS  Feature IC (Spearman w/ remR) | train-stable: ${fsStable.map((j) => FEAT_NAMES[j]).join(', ')}`);
FEAT_NAMES.forEach((nm, j) => {
  const r1 = spearman(fsTr21.X.map(r=>r[j]), fsTr21.y), r2 = spearman(fsH1.X.map(r=>r[j]), fsH1.y), r3 = spearman(fsNew.X.map(r=>r[j]), fsNew.y);
  if (Math.abs(r1) >= 0.05 || Math.abs(r2) >= 0.08) console.log(`  FS  ${nm.padEnd(14)}: 21-24 ${r1>=0?'+':''}${r1.toFixed(3)} | H1 ${r2>=0?'+':''}${r2.toFixed(3)} | New ${r3>=0?'+':''}${r3.toFixed(3)}`);
});

const rCapAll = fitRidge(capTr21.X, capTr21.y, 1000);
const rCapStb = capStable.length >= 2 ? fitRidge(capTr21.X, capTr21.y, 500, capStable) : rCapAll;
const rCapF50 = fitRidge(capF50Tr21.X, capF50Tr21.y, 1000);
const rFsAll  = fitRidge(fsTr21.X, fsTr21.y, 500);
const rFsStb  = fsStable.length >= 2 ? fitRidge(fsTr21.X, fsTr21.y, 200, fsStable) : rFsAll;
const lCapSl  = fitLogistic(capTr21.X, capTr21.ySl, 150);
const lFsSl   = fitLogistic(fsTr21.X, fsTr21.ySl, 100);

// Print standardized weights of sign-stable CAP/FS Ridge
console.log('\nRIDGE WEIGHTS — CAP_STABLE:', rCapStb.cols.map((j, c) => `${FEAT_NAMES[j]}:${rCapStb.w[c]>=0?'+':''}${rCapStb.w[c].toFixed(2)}`).join(' | '));
console.log('RIDGE WEIGHTS — FS_STABLE :', rFsStb.cols.map((j, c) => `${FEAT_NAMES[j]}:${rFsStb.w[c]>=0?'+':''}${rFsStb.w[c].toFixed(2)}`).join(' | '));
console.log('LOGIT SL WEIGHTS — CAP top:', FEAT_NAMES.map((n, j) => [n, lCapSl.w[j]]).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,6).map(([n,w])=>`${n}:${w>=0?'+':''}${w.toFixed(2)}`).join(' | '));
console.log('LOGIT SL WEIGHTS — FS  top:', FEAT_NAMES.map((n, j) => [n, lFsSl.w[j]]).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,6).map(([n,w])=>`${n}:${w>=0?'+':''}${w.toFixed(2)}`).join(' | '));

function runPort(trs, cfg, gap = 0, rule = null) {
  const byTs = new Map(); for (const t of trs) { if (!byTs.has(t.ts)) byTs.set(t.ts, []); byTs.get(t.ts).push(t); }
  const tsList = [...byTs.keys()].sort((a, b) => a - b);
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), slCnt = 0, exCnt = 0, tot = 0, closed = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (d >= 15) brk = true; else if (d <= 7.5) brk = false; cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); closed.push(t); open.splice(i, 1); } };
  for (const ts of tsList) {
    fl(ts);
    const batch = byTs.get(ts).sort((a, b) => cfg.rank === 'chg' ? a.chg - b.chg : b.qv - a.qv);
    for (const tr of batch) {
      if (tr.isCap) {
        if (tr.br >= 55) continue;
        if (cfg.minFl > 0 && tr.flushRate < cfg.minFl) continue;
        if (cfg.maxCapChg !== null && cfg.maxCapChg !== undefined && tr.chg > cfg.maxCapChg) continue;
      }
      if (act.has(tr.sym) || (cd.get(tr.sym) || 0) > ts || open.length >= (cfg.maxOpen || 20)) continue;
      const m = eq * (tr.isCap ? cfg.capPct : cfg.fsPct) * (brk ? 0.5 : 1.0);
      if (eq - open.reduce((s, o) => s + o.m, 0) < m || m < 10) continue;
      const o = simStatic(tr, gap, rule, cfg.fundCut || 0);
      if (o.reason === 'SL') slCnt++; if (o.reason === 'RULE_EXIT' || o.reason === 'FUND_CUT') exCnt++; tot++;
      act.add(tr.sym); open.push({ sym: tr.sym, yr: tr.yr, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)) });
    }
  }
  fl(1e15);
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex5 = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  const yrs = [...new Set(closed.map((t) => t.yr))].sort().map((y) => `${y}:${closed.filter((t) => t.yr === y).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join('|');
  return { eq, dd, ex5, slPct: tot ? (slCnt / tot) * 100 : 0, exPct: tot ? (exCnt / tot) * 100 : 0, tot, yrs };
}

console.log('\n=== APEX_V2 SIZING & PLATEAU SWEEP (NO ML EXIT, `<=1.0x`, `DD-Brake 15/7.5`) ===');
console.log(`${'Config'.padEnd(32)} | ${'21-24 G0/G20 (DD,ex5,Yrs)'.padEnd(40)} | ${'H1_25 G0/G20 (DD,Q1/Q2)'.padEnd(28)} | New223 G0/G20 (DD)`);
for (const [nm, cfg] of [
  ['BASE APEX (5/2.5, fl50, <=-20)', { maxOpen: 20, fsPct: 0.05, capPct: 0.025, minFl: 50, maxCapChg: -20, rank: 'chg' }],
  ['APEX_V2 (5/5, fl50, <=-20)',     { maxOpen: 20, fsPct: 0.05, capPct: 0.05,  minFl: 50, maxCapChg: -20, rank: 'chg' }],
  ['APEX_V2 + fundCut 5%',           { maxOpen: 20, fsPct: 0.05, capPct: 0.05,  minFl: 50, maxCapChg: -20, rank: 'chg', fundCut: 5 }],
  ['APEX_V2 + fundCut 8%',           { maxOpen: 20, fsPct: 0.05, capPct: 0.05,  minFl: 50, maxCapChg: -20, rank: 'chg', fundCut: 8 }],
  ['APEX_V2 CAP 6% / FS 5% (18s)',   { maxOpen: 16, fsPct: 0.05, capPct: 0.06,  minFl: 50, maxCapChg: -20, rank: 'chg' }],
  ['APEX_V2 CAP 7.5% / FS 5% (13s)', { maxOpen: 13, fsPct: 0.05, capPct: 0.075, minFl: 50, maxCapChg: -20, rank: 'chg' }],
  ['APEX_V2 CAP 5/5, fl>=40%',       { maxOpen: 20, fsPct: 0.05, capPct: 0.05,  minFl: 40, maxCapChg: -20, rank: 'chg' }],
  ['APEX_V2 CAP 5/5, fl>=60%',       { maxOpen: 20, fsPct: 0.05, capPct: 0.05,  minFl: 60, maxCapChg: -20, rank: 'chg' }],
  ['APEX_V2 CAP 5/5, chg<=-18%',     { maxOpen: 20, fsPct: 0.05, capPct: 0.05,  minFl: 50, maxCapChg: -18, rank: 'chg' }],
  ['APEX_V2 CAP 5/5, chg<=-22%',     { maxOpen: 20, fsPct: 0.05, capPct: 0.05,  minFl: 50, maxCapChg: -22, rank: 'chg' }],
  ['APEX_V2 CAP 5/5, rank QV',       { maxOpen: 20, fsPct: 0.05, capPct: 0.05,  minFl: 50, maxCapChg: -20, rank: 'qv' }]
]) {
  const a0 = runPort(tr21, cfg, 0), a20 = runPort(tr21, cfg, 20);
  const h0 = runPort(trH1, cfg, 0), h20 = runPort(trH1, cfg, 20);
  const n0 = runPort(trNew, cfg, 0), n20 = runPort(trNew, cfg, 20);
  console.log(`${nm.padEnd(32)} | $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)}(D${a0.dd.toFixed(0).padStart(2)}%,x${a0.ex5.toFixed(0).padStart(3)},${a0.yrs}) | $${h0.eq.toFixed(0).padStart(4)}/$${h20.eq.toFixed(0).padStart(4)}(D${h0.dd.toFixed(0).padStart(2)}%,${h0.yrs}) | $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}(D${n0.dd.toFixed(0)}%)`);
}

const mkExit = (fn) => ({ tr, b, i, curR, mfe, mae, cumFundR }) => (CHECKPOINTS_H.includes(b.h) && fn(tr, buildFeat(tr, i, curR, mfe, mae, cumFundR), curR, mfe, mae, cumFundR) ? 'EXIT' : null);
const EXIT_RULES = [
  ['STATIC 48h (Base)',            null],
  ['RULE TRAIL 15pp (mfe>=25)',    ({ mfe, curR }) => (mfe >= 25 && mfe - curR >= 15 ? 'EXIT' : null)],
  ['RULE CAP TRAIL 15pp (mfe>=25)',({ tr, mfe, curR }) => (tr.isCap && mfe >= 25 && mfe - curR >= 15 ? 'EXIT' : null)],
  ['RULE CAP TRAIL 12pp (mfe>=20)',({ tr, mfe, curR }) => (tr.isCap && mfe >= 20 && mfe - curR >= 12 ? 'EXIT' : null)],
  ['RULE FS_TP +25%',              ({ tr, curR }) => (!tr.isCap && curR >= 25 ? 'EXIT' : null)],
  ['RULE CAP_TR15+FS_TP25',        ({ tr, mfe, curR }) => ((tr.isCap && mfe >= 25 && mfe - curR >= 15) || (!tr.isCap && curR >= 25) ? 'EXIT' : null)],
  ['ML CAP_STB (<0%)',             mkExit((tr, x) => tr.isCap && rCapStb.predict(x) < 0)],
  ['ML CAP_STB (<-2%)',            mkExit((tr, x) => tr.isCap && rCapStb.predict(x) < -2)],
  ['ML CAP_F50 (<0%)',             mkExit((tr, x) => tr.isCap && rCapF50.predict(x) < 0)],
  ['ML CAP_ALL (<0%)',             mkExit((tr, x) => tr.isCap && rCapAll.predict(x) < 0)],
  ['ML FS_STB  (<0%)',             mkExit((tr, x) => !tr.isCap && rFsStb.predict(x) < 0)],
  ['ML FS_ALL  (<0%)',             mkExit((tr, x) => !tr.isCap && rFsAll.predict(x) < 0)],
  ['ML BOTH_STB (<0%)',            mkExit((tr, x) => (tr.isCap ? rCapStb.predict(x) : rFsStb.predict(x)) < 0)],
  ['ML BOTH_STB (<-2%)',           mkExit((tr, x) => (tr.isCap ? rCapStb.predict(x) : rFsStb.predict(x)) < -2)],
  ['ML BOTH_ALL (<0%)',            mkExit((tr, x) => (tr.isCap ? rCapAll.predict(x) : rFsAll.predict(x)) < 0)],
  ['ML BOTH_ALL (<-2%)',           mkExit((tr, x) => (tr.isCap ? rCapAll.predict(x) : rFsAll.predict(x)) < -2)],
  ['LOGIT P(SL)>=35% BOTH',        mkExit((tr, x) => (tr.isCap ? lCapSl.predictProb(x) : lFsSl.predictProb(x)) >= 0.35)],
  ['LOGIT P(SL)>=45% BOTH',        mkExit((tr, x) => (tr.isCap ? lCapSl.predictProb(x) : lFsSl.predictProb(x)) >= 0.45)],
  ['LOGIT P(SL)>=55% BOTH',        mkExit((tr, x) => (tr.isCap ? lCapSl.predictProb(x) : lFsSl.predictProb(x)) >= 0.55)]
];

for (const [bNm, bCfg] of [
  ['APEX_V2 (5/5, fl50, <=-20, fCut5)', { maxOpen: 20, fsPct: 0.05, capPct: 0.05, minFl: 50, maxCapChg: -20, rank: 'chg', fundCut: 5 }],
  ['SAFE_20S_C5 (5/2.5, br<55)',        { maxOpen: 20, fsPct: 0.05, capPct: 0.025, minFl: 0, maxCapChg: null, rank: 'qv' }]
]) {
  console.log(`\n=== SPLIT ML EXIT v2 ON ${bNm} (TRAINED 100% ON 2021-2024!) ===`);
  console.log(`${'Rule'.padEnd(30)} | ${'21-24(IS) G0/G20 (D,S)'.padEnd(23)} | ${'H1_25(BLIND) G0/G20(D,S)'.padEnd(25)} | New223(BLIND) G0/G20 (D,S,ex%)`);
  for (const [nm, rl] of EXIT_RULES) {
    const a0 = runPort(tr21, bCfg, 0, rl), a20 = runPort(tr21, bCfg, 20, rl);
    const h0 = runPort(trH1, bCfg, 0, rl), h20 = runPort(trH1, bCfg, 20, rl);
    const n0 = runPort(trNew, bCfg, 0, rl), n20 = runPort(trNew, bCfg, 20, rl);
    console.log(`${nm.padEnd(30)} | $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)}(${a0.dd.toFixed(0).padStart(2)}%,${a0.slPct.toFixed(0).padStart(2)}%) | $${h0.eq.toFixed(0).padStart(4)}/$${h20.eq.toFixed(0).padStart(4)}(${h0.dd.toFixed(0).padStart(2)}%,${h0.slPct.toFixed(0).padStart(2)}%) | $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}(${n0.dd.toFixed(0)}%,${n0.slPct.toFixed(0)}%,x${n0.exPct.toFixed(0)}%)`);
  }
}
