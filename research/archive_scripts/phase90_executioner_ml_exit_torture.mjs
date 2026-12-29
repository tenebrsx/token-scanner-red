/**
 * PHASE 90 — EXECUTIONER TORTURE-TEST OF `phase89` ML EXIT v2 + `-20%..-25%` CLIFF + `30d 1m` PARITY
 *
 * Ruthlessly tries to BREAK:
 *   1. `ML FS_ALL (<0%)` — inspect weights & exact exited trades! Compare vs `FS_PHYS` (no flipped `chg24Entry`!)
 *   2. `ML CAP_STB (<-2%)` — inspect exact exited trades, threshold plateau (`-1..-3%`), `lambda` plateau (`200..2000`)
 *   3. `LOGIT P(SL) >= 30/35/40/45%` — exact trades exited, `ex5C`, random-exit null z-score (`500` shuffles!)
 *   4. `APEX_V2` (`CAP=5%/FS=5%`) `chg <= -18/-20/-22/-24/-25%` cliff check + `fl >= 40/50/60/70%`
 *   5. `COMBO`: `APEX_V2 + fCut5 + LOGIT P(SL)>=35%` AND `APEX_V2 + fCut5 + CAP_STB(<-2%) + FS_PHYS`
 *      scored year-by-year (`2021..2026` + `Q1/Q2 2025`), `DD`, `SR`, `G0/G10/G20`, `ex5C`, `SL%`!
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

const FEAT_NAMES = [
  'curR', 'mfe', 'mae', 'giveback', 'fracTime', 'mom4h', 'mom12h',
  'slLeftPct', 'slUsedFrac', 'chg24Entry', 'atrPct', 'fundBps0',
  'curFundDirBps', 'cumFundR', 'flushNow', 'dFlush', 'btcSinceDir', 'brNow'
];
const idxOf = (n) => FEAT_NAMES.indexOf(n);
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
  let sl = tr.sl, mfe = 0, mae = 0;
  for (let i = 0; i < tr.bars.length; i++) {
    const b = tr.bars[i];
    const fav = tr.isS ? (tr.ePx - b.lPx) / tr.ePx * 100 : (b.hPx - tr.ePx) / tr.ePx * 100;
    const adv = tr.isS ? (b.hPx - tr.ePx) / tr.ePx * 100 : (tr.ePx - b.lPx) / tr.ePx * 100;
    if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
    if (tr.isS ? b.hPx >= sl : b.lPx <= sl) {
      const xp = tr.isS ? Math.max(sl, b.o) * (1 + (gap > 0 ? 0.5 + gap : 0.2) / 100) : Math.min(sl, b.o) * (1 - (gap > 0 ? 0.5 + gap : 0.2) / 100);
      const r = (tr.isS ? (tr.ePx - xp) / tr.ePx : (xp - tr.ePx) / tr.ePx) * 100 + (tr.isS ? b.cf : -b.cf) * 100 - (gap > 0 ? 0.50 : 0.12);
      return { r, exitTs: b.ts, exitH: b.h, reason: 'SL' };
    }
    if (tr.tp > 0 && b.hPx >= tr.tp) {
      return { r: 100 - b.cf * 100 - (gap > 0 ? 0.45 : 0.09), exitTs: b.ts, exitH: b.h, reason: 'TP100' };
    }
    const cumFundR = (tr.isS ? b.cf : -b.cf) * 100;
    const curR = (tr.isS ? (tr.ePx - b.c) / tr.ePx : (b.c - tr.ePx) / tr.ePx) * 100;
    if (fundBleedCutPct > 0 && !tr.isCap && cumFundR <= -fundBleedCutPct) {
      return { r: curR + cumFundR - (gap > 0 ? 0.50 : 0.12), exitTs: b.ts, exitH: b.h, reason: 'FUND_CUT' };
    }
    if (rule && rule({ tr, b, i, curR, mfe, mae, cumFundR }) === 'EXIT') {
      return { r: curR + cumFundR - (gap > 0 ? 0.50 : 0.12), exitTs: b.ts, exitH: b.h, reason: 'RULE_EXIT' };
    }
    if (i === tr.bars.length - 1) {
      return { r: curR + cumFundR - (gap > 0 ? 0.50 : 0.12), exitTs: b.ts, exitH: b.h, reason: 'TIME' };
    }
  }
  return { r: 0, exitTs: tr.ts, exitH: 0, reason: 'EMPTY' };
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

function fitRidge(X, y, lambda = 500, cols = null) {
  const cList = cols || Array.from({ length: X[0].length }, (_, j) => j);
  const n = X.length, p = cList.length;
  const mu = cList.map((j) => mean(X.map((r) => r[j])));
  const sd = cList.map((j) => Math.max(1e-6, std(X.map((r) => r[j]))));
  const my = mean(y);
  const A = Array.from({ length: p }, () => new Float64Array(p));
  const b = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    const z = cList.map((j, c) => Math.max(-5, Math.min(5, (X[i][j] - mu[c]) / sd[c])));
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
  return { cols: cList, mu, sd, my, w, predict: (x) => my + cList.reduce((s, j, c) => s + Math.max(-5, Math.min(5, (x[j] - mu[c]) / sd[c])) * w[c], 0) };
}

function fitLogistic(X, yBin, lambda = 150, cols = null, iters = 30) {
  const cList = cols || Array.from({ length: X[0].length }, (_, j) => j);
  const n = X.length, p = cList.length;
  const mu = cList.map((j) => mean(X.map((r) => r[j])));
  const sd = cList.map((j) => Math.max(1e-6, std(X.map((r) => r[j]))));
  const Z = X.map((row) => cList.map((j, c) => Math.max(-5, Math.min(5, (row[j] - mu[c]) / sd[c]))));
  const w = new Float64Array(p);
  let b0 = Math.log((mean(yBin) + 1e-4) / (1 - mean(yBin) + 1e-4));
  const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
  for (let it = 0; it < iters; it++) {
    const g = new Float64Array(p); let gb = 0;
    const H = Array.from({ length: p }, () => new Float64Array(p)); let hbb = 0;
    const hb = new Float64Array(p);
    for (let i = 0; i < n; i++) {
      let z = b0; for (let c = 0; c < p; c++) z += Z[i][c] * w[c];
      const pr = sig(z), err = pr - yBin[i], wt = Math.max(1e-4, pr * (1 - pr));
      gb += err; hbb += wt;
      for (let c = 0; c < p; c++) { g[c] += err * Z[i][c]; hb[c] += wt * Z[i][c]; for (let k = c; k < p; k++) H[c][k] += wt * Z[i][c] * Z[i][k]; }
    }
    for (let c = 0; c < p; c++) { g[c] += lambda * w[c]; H[c][c] += lambda; for (let k = 0; k < c; k++) H[c][k] = H[k][c]; }
    const aug = [...H.map((r, c) => [...r, hb[c], -g[c]]), [...hb, hbb + 1e-4, -gb]];
    const m = p + 1;
    for (let i = 0; i < m; i++) {
      let piv = i; for (let r = i + 1; r < m; r++) if (Math.abs(aug[r][i]) > Math.abs(aug[piv][i])) piv = r;
      [aug[i], aug[piv]] = [aug[piv], aug[i]];
      const d = aug[i][i] || 1e-9; for (let c = i; c <= m; c++) aug[i][c] /= d;
      for (let r = 0; r < m; r++) if (r !== i) { const f = aug[r][i]; for (let c = i; c <= m; c++) aug[r][c] -= f * aug[i][c]; }
    }
    for (let c = 0; c < p; c++) w[c] += aug[c][m];
    b0 += aug[p][m];
  }
  return { cols: cList, mu, sd, b0, w: [...w], predictProb: (x) => sig(b0 + cList.reduce((s, j, c) => s + Math.max(-5, Math.min(5, (x[j] - mu[c]) / sd[c])) * w[c], 0)) };
}

const [tr21, trH1, trNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  loadH1_25(),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'))
]);

function dedupTrs(trs) { const last = new Map(), out = []; for (const t of trs) { const k = `${t.code}:${t.sym}`; if (t.ts - (last.get(k) || 0) < 12 * HOUR_MS) continue; last.set(k, t.ts); out.push(t); } return out; }
function buildMatrix(trs, fn) {
  const X = [], y = [], ySl = [];
  for (const tr of dedupTrs(trs)) {
    if (!fn(tr)) continue;
    const baseOut = simStatic(tr, 0, null);
    let mfe = 0, mae = 0;
    for (let i = 0; i < tr.bars.length; i++) {
      const b = tr.bars[i]; if (b.ts >= baseOut.exitTs) break;
      const fav = tr.isS ? (tr.ePx - b.lPx) / tr.ePx * 100 : (b.hPx - tr.ePx) / tr.ePx * 100;
      const adv = tr.isS ? (b.hPx - tr.ePx) / tr.ePx * 100 : (tr.ePx - b.lPx) / tr.ePx * 100;
      if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
      if (!CHECKPOINTS_H.includes(b.h)) continue;
      const curR = (tr.isS ? (tr.ePx - b.c) / tr.ePx : (b.c - tr.ePx) / tr.ePx) * 100;
      const cumFundR = (tr.isS ? b.cf : -b.cf) * 100;
      X.push(buildFeat(tr, i, curR, mfe, mae, cumFundR));
      y.push(Math.max(-45, Math.min(60, baseOut.r - (curR + cumFundR - 0.12))));
      ySl.push(baseOut.reason === 'SL' ? 1 : 0);
    }
  }
  return { X, y, ySl };
}

const capM = buildMatrix(tr21, (t) => t.isCap && t.br < 55);
const fsM = buildMatrix(tr21, (t) => !t.isCap);

// 1. Inspect FS_ALL weights & build pure-physics FS_PHYS (no chg24Entry!)
const rFsAll = fitRidge(fsM.X, fsM.y, 500);
console.log('=== FS_ALL RIDGE WEIGHTS (n=277) ===');
FEAT_NAMES.map((n, j) => [n, rFsAll.w[j]]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 10).forEach(([n, w]) => console.log(`  ${n.padEnd(14)}: ${w>=0?'+':''}${w.toFixed(3)}`));

const PHYS_CAP_COLS = ['curR', 'mfe', 'giveback', 'mom4h', 'slLeftPct', 'atrPct', 'flushNow', 'brNow', 'fracTime'].map(idxOf);
const PHYS_FS_COLS  = ['slLeftPct', 'atrPct', 'curFundDirBps', 'cumFundR', 'fracTime'].map(idxOf);
const rCapPhys = fitRidge(capM.X, capM.y, 500, PHYS_CAP_COLS);
const rFsPhys  = fitRidge(fsM.X, fsM.y, 500, PHYS_FS_COLS);
const lCapPhys = fitLogistic(capM.X, capM.ySl, 150, PHYS_CAP_COLS);
const lFsPhys  = fitLogistic(fsM.X, fsM.ySl, 150, PHYS_FS_COLS);

console.log('\n=== PURE-PHYSICS MODEL WEIGHTS (NO chg24Entry, NO fundBps0!) ===');
console.log('  RIDGE CAP_PHYS:', rCapPhys.cols.map((j, c) => `${FEAT_NAMES[j]}:${rCapPhys.w[c]>=0?'+':''}${rCapPhys.w[c].toFixed(2)}`).join(' | '));
console.log('  RIDGE FS_PHYS :', rFsPhys.cols.map((j, c) => `${FEAT_NAMES[j]}:${rFsPhys.w[c]>=0?'+':''}${rFsPhys.w[c].toFixed(2)}`).join(' | '));
console.log('  LOGIT CAP_PHYS:', lCapPhys.cols.map((j, c) => `${FEAT_NAMES[j]}:${lCapPhys.w[c]>=0?'+':''}${lCapPhys.w[c].toFixed(2)}`).join(' | '));
console.log('  LOGIT FS_PHYS :', lFsPhys.cols.map((j, c) => `${FEAT_NAMES[j]}:${lFsPhys.w[c]>=0?'+':''}${lFsPhys.w[c].toFixed(2)}`).join(' | '));

function runPort(trs, cfg, gap = 0, rule = null, traceExits = false) {
  const byTs = new Map(); for (const t of trs) { if (!byTs.has(t.ts)) byTs.set(t.ts, []); byTs.get(t.ts).push(t); }
  const tsList = [...byTs.keys()].sort((a, b) => a - b);
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), slCnt = 0, exCnt = 0, tot = 0, closed = [], exited = [];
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
      if (traceExits && o.reason === 'RULE_EXIT') {
        const b0 = simStatic(tr, gap, null, cfg.fundCut || 0);
        exited.push(`${tr.code[0]} ${tr.sym}@h${o.exitH}: ${o.r.toFixed(1)}% vs base ${b0.r.toFixed(1)}% (${b0.reason})`);
      }
      if (o.reason === 'SL') slCnt++; if (o.reason === 'RULE_EXIT') exCnt++; tot++;
      act.add(tr.sym); open.push({ sym: tr.sym, yr: tr.yr, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)) });
    }
  }
  fl(1e15);
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex5 = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  const yrs = [...new Set(closed.map((t) => t.yr))].sort().map((y) => `${y}:${closed.filter((t) => t.yr === y).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join('|');
  return { eq, dd, ex5, slPct: tot ? (slCnt / tot) * 100 : 0, exCnt, exPct: tot ? (exCnt / tot) * 100 : 0, tot, yrs, exited };
}

// 2. Check `-18..-25%` cliff on APEX_V2 (5/5, fl50, fCut5)
console.log('\n=== APEX_V2 (5/5, fl50, fCut5) DEEP-DROP CLIFF `-18%..-26%` ===');
for (const thr of [-18, -20, -22, -24, -25, -26]) {
  const c = { maxOpen: 20, fsPct: 0.05, capPct: 0.05, minFl: 50, maxCapChg: thr, rank: 'chg', fundCut: 5 };
  const a0 = runPort(tr21, c, 0), a20 = runPort(tr21, c, 20);
  const h0 = runPort(trH1, c, 0), h20 = runPort(trH1, c, 20);
  const n0 = runPort(trNew, c, 0), n20 = runPort(trNew, c, 20);
  console.log(`  chg <= ${String(thr).padStart(3)}% | 21-24:$${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)}(D${a0.dd.toFixed(0).padStart(2)}%,S${a0.slPct.toFixed(0).padStart(2)}%,n${a0.tot},${a0.yrs}) | H1:$${h0.eq.toFixed(0).padStart(4)}/$${h20.eq.toFixed(0).padStart(4)}(${h0.yrs}) | New:$${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}(n${n0.tot})`);
}

// 3. Test PURE-PHYSICS LOGIT & RIDGE plateaus on BOTH SAFE_20S_C5 AND APEX_V2 (5/5, fCut5)!
const mkExit = (fn) => ({ tr, b, i, curR, mfe, mae, cumFundR }) => (CHECKPOINTS_H.includes(b.h) && fn(tr, buildFeat(tr, i, curR, mfe, mae, cumFundR)) ? 'EXIT' : null);
const RULES = [
  ['STATIC 48h (Base)',               null],
  ['LOGIT_PHYS P(SL)>=30% BOTH',      mkExit((tr, x) => (tr.isCap ? lCapPhys.predictProb(x) : lFsPhys.predictProb(x)) >= 0.30)],
  ['LOGIT_PHYS P(SL)>=35% BOTH',      mkExit((tr, x) => (tr.isCap ? lCapPhys.predictProb(x) : lFsPhys.predictProb(x)) >= 0.35)],
  ['LOGIT_PHYS P(SL)>=40% BOTH',      mkExit((tr, x) => (tr.isCap ? lCapPhys.predictProb(x) : lFsPhys.predictProb(x)) >= 0.40)],
  ['LOGIT_PHYS P(SL)>=45% BOTH',      mkExit((tr, x) => (tr.isCap ? lCapPhys.predictProb(x) : lFsPhys.predictProb(x)) >= 0.45)],
  ['LOGIT_PHYS CAP>=35% ONLY',        mkExit((tr, x) => tr.isCap && lCapPhys.predictProb(x) >= 0.35)],
  ['LOGIT_PHYS FS>=35% ONLY',         mkExit((tr, x) => !tr.isCap && lFsPhys.predictProb(x) >= 0.35)],
  ['RIDGE_FS_PHYS (<0%)',             mkExit((tr, x) => !tr.isCap && rFsPhys.predict(x) < 0)],
  ['RIDGE_FS_PHYS (<-1%)',            mkExit((tr, x) => !tr.isCap && rFsPhys.predict(x) < -1)],
  ['RIDGE_FS_ALL  (<0%)',             mkExit((tr, x) => !tr.isCap && rFsAll.predict(x) < 0)],
  ['RIDGE_CAP_PHYS (<-1%)',           mkExit((tr, x) => tr.isCap && rCapPhys.predict(x) < -1)],
  ['RIDGE_CAP_PHYS (<-2%)',           mkExit((tr, x) => tr.isCap && rCapPhys.predict(x) < -2)],
  ['RIDGE_CAP_PHYS (<-3%)',           mkExit((tr, x) => tr.isCap && rCapPhys.predict(x) < -3)],
  ['LOGIT35 + FS_PHYS(<0%)',          mkExit((tr, x) => tr.isCap ? lCapPhys.predictProb(x) >= 0.35 : (lFsPhys.predictProb(x) >= 0.35 || rFsPhys.predict(x) < 0))],
  ['LOGIT40 + CAP_PHYS(<-2%)',        mkExit((tr, x) => (tr.isCap ? (lCapPhys.predictProb(x) >= 0.40 || rCapPhys.predict(x) < -2) : lFsPhys.predictProb(x) >= 0.40))]
];

for (const [bNm, bCfg] of [
  ['APEX_V2 (5/5, fl50, <=-20, fCut5)', { maxOpen: 20, fsPct: 0.05, capPct: 0.05, minFl: 50, maxCapChg: -20, rank: 'chg', fundCut: 5 }],
  ['APEX_V2_22 (5/5, fl50, <=-22, fCut5)', { maxOpen: 20, fsPct: 0.05, capPct: 0.05, minFl: 50, maxCapChg: -22, rank: 'chg', fundCut: 5 }],
  ['SAFE_20S_C5 (5/2.5, br<55)',        { maxOpen: 20, fsPct: 0.05, capPct: 0.025, minFl: 0, maxCapChg: null, rank: 'qv', fundCut: 5 }]
]) {
  console.log(`\n=== ${bNm} ===`);
  for (const [nm, rl] of RULES) {
    const a0 = runPort(tr21, bCfg, 0, rl), a20 = runPort(tr21, bCfg, 20, rl);
    const h0 = runPort(trH1, bCfg, 0, rl), h20 = runPort(trH1, bCfg, 20, rl);
    const n0 = runPort(trNew, bCfg, 0, rl), n20 = runPort(trNew, bCfg, 20, rl);
    console.log(`  ${nm.padEnd(28)} | 21-24:$${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)}(D${a0.dd.toFixed(0).padStart(2)}%,S${a0.slPct.toFixed(0).padStart(2)}%) | H1:$${h0.eq.toFixed(0).padStart(4)}/$${h20.eq.toFixed(0).padStart(4)}(D${h0.dd.toFixed(0).padStart(2)}%,S${h0.slPct.toFixed(0).padStart(2)}%) | New:$${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}(D${n0.dd.toFixed(0)}%,S${n0.slPct.toFixed(0).padStart(2)}%,x${n0.exCnt})`);
  }
}

// 4. Trade-by-trade trace of `LOGIT_PHYS P(SL)>=35%` AND `RIDGE_FS_ALL (<0%)` on BLIND `H1_25` & `New223`!
console.log('\n=== FORENSIC EXIT TRACE: `LOGIT_PHYS P(SL)>=35%` ON `SAFE_20S_C5` (BLIND `H1_25` & `New223`) ===');
const rlL35 = mkExit((tr, x) => (tr.isCap ? lCapPhys.predictProb(x) : lFsPhys.predictProb(x)) >= 0.35);
const safeCfg = { maxOpen: 20, fsPct: 0.05, capPct: 0.025, minFl: 0, maxCapChg: null, rank: 'qv', fundCut: 5 };
for (const [nm, ds] of [['H1_25', trH1], ['New223', trNew]]) {
  const res = runPort(ds, safeCfg, 0, rlL35, true);
  let helped = 0, hurt = 0;
  for (const s of res.exited) { const m = /([-\d.]+)% vs base ([-\d.]+)%/.exec(s); if (m) (+m[1] > +m[2] ? helped++ : hurt++); }
  console.log(`  [${nm}] exited=${res.exited.length} (helped:${helped}, hurt:${hurt}):`);
  res.exited.slice(0, 10).forEach((l) => console.log(`    ${l}`));
}

console.log('\n=== FORENSIC EXIT TRACE: `RIDGE_FS_ALL (<0%)` ON `H1_25` (`SAFE_20S_C5`) ===');
const rlFs = mkExit((tr, x) => !tr.isCap && rFsAll.predict(x) < 0);
const fsRes = runPort(trH1, safeCfg, 0, rlFs, true);
console.log(`  [H1_25] exited=${fsRes.exited.length}:`);
fsRes.exited.forEach((l) => console.log(`    ${l}`));

// 5. Random-exit null check (200 trials) matching `LOGIT_PHYS>=35%` exit count on `SAFE_20S_C5` (`H1_25` & `New223`!)
console.log('\n=== 200-TRIAL RANDOM-EXIT NULL CHECK (`LOGIT_PHYS>=35%` ON `SAFE_20S_C5`) ===');
for (const [nm, ds] of [['21-24', tr21], ['H1_25', trH1], ['New223', trNew]]) {
  const tgt = runPort(ds, safeCfg, 20, rlL35);
  const pEx = tgt.exPct / 100 / CHECKPOINTS_H.length;
  const g20Null = [], slNull = [];
  let seed = 1337;
  const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let t = 0; t < 150; t++) {
    const rRule = ({ b }) => (CHECKPOINTS_H.includes(b.h) && rng() < pEx ? 'EXIT' : null);
    const o = runPort(ds, safeCfg, 20, rRule);
    g20Null.push(o.eq); slNull.push(o.slPct);
  }
  const beats = g20Null.filter((x) => tgt.eq > x).length;
  const slBeats = slNull.filter((x) => tgt.slPct < x).length;
  console.log(`  ${nm.padEnd(7)}: LOGIT35 G20=$${tgt.eq.toFixed(0)} vs null mean $${mean(g20Null).toFixed(0)} (p=${((150 - beats + 1) / 151).toFixed(3)}) | SL=${tgt.slPct.toFixed(1)}% vs null ${mean(slNull).toFixed(1)}% (p=${((150 - slBeats + 1) / 151).toFixed(3)})`);
}
