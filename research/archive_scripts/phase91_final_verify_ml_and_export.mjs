/**
 * PHASE 91 — FINAL NULL-TEST OF `RIDGE_FS_ALL` vs `RIDGE_FS_NOCHG`, `LOGIT_PHYS CAP` ON `APEX_V2` & `SAFE_20S_C5`,
 *            `30D 1M` (`14.26M` BARS) PARITY, AND EXPORT OF ISOLATED `models/wallet_a_exit_logit.json`!
 *
 * Trains strictly on `2021–2024` (`387` coins, ZERO peeking into `H1 2025`, `UNSEEN 223`, or `30d 1m`!).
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
const OUT_MODEL = '/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_exit_logit.json';
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function lastAtOrBefore(arr, ts, getTs) { let lo = 0, hi = arr.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 0 ? arr[ans] : null; }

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
      return { r, exitTs: b.ts, reason: 'SL' };
    }
    if (tr.tp > 0 && b.hPx >= tr.tp) return { r: 100 - b.cf * 100 - (gap > 0 ? 0.45 : 0.09), exitTs: b.ts, reason: 'TP100' };
    const cumFundR = (tr.isS ? b.cf : -b.cf) * 100;
    const curR = (tr.isS ? (tr.ePx - b.c) / tr.ePx : (b.c - tr.ePx) / tr.ePx) * 100;
    if (fundBleedCutPct > 0 && !tr.isCap && cumFundR <= -fundBleedCutPct) return { r: curR + cumFundR - (gap > 0 ? 0.50 : 0.12), exitTs: b.ts, reason: 'FUND_CUT' };
    if (rule && rule({ tr, b, i, curR, mfe, mae, cumFundR }) === 'EXIT') return { r: curR + cumFundR - (gap > 0 ? 0.50 : 0.12), exitTs: b.ts, reason: 'RULE_EXIT' };
    if (i === tr.bars.length - 1) return { r: curR + cumFundR - (gap > 0 ? 0.50 : 0.12), exitTs: b.ts, reason: 'TIME' };
  }
  return { r: 0, exitTs: tr.ts, reason: 'EMPTY' };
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
  return { cols: cList, names: cList.map((j) => FEAT_NAMES[j]), mu, sd, my, w, predict: (x) => my + cList.reduce((s, j, c) => s + Math.max(-5, Math.min(5, (x[j] - mu[c]) / sd[c])) * w[c], 0) };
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
  return { cols: cList, names: cList.map((j) => FEAT_NAMES[j]), mu, sd, b0, w: [...w], predictProb: (x) => sig(b0 + cList.reduce((s, j, c) => s + Math.max(-5, Math.min(5, (x[j] - mu[c]) / sd[c])) * w[c], 0)) };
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
const PHYS_CAP_COLS = ['curR', 'mfe', 'giveback', 'mom4h', 'slLeftPct', 'atrPct', 'flushNow', 'brNow', 'fracTime'].map(idxOf);
const FS_NOCHG_COLS = FEAT_NAMES.map((n, i) => (n === 'chg24Entry' ? -1 : i)).filter((i) => i >= 0);

const lCapPhys = fitLogistic(capM.X, capM.ySl, 150, PHYS_CAP_COLS);
const rFsAll = fitRidge(fsM.X, fsM.y, 500);
const rFsNoChg = fitRidge(fsM.X, fsM.y, 500, FS_NOCHG_COLS);

function runPort(trs, cfg, gap = 0, rule = null) {
  const byTs = new Map(); for (const t of trs) { if (!byTs.has(t.ts)) byTs.set(t.ts, []); byTs.get(t.ts).push(t); }
  const tsList = [...byTs.keys()].sort((a, b) => a - b);
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), slCnt = 0, exCnt = 0, tot = 0;
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (d >= 15) brk = true; else if (d <= 7.5) brk = false; cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1); } };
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
      if (o.reason === 'SL') slCnt++; if (o.reason === 'RULE_EXIT') exCnt++; tot++;
      act.add(tr.sym); open.push({ sym: tr.sym, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)) });
    }
  }
  fl(1e15);
  return { eq, dd, slPct: tot ? (slCnt / tot) * 100 : 0, exPct: tot ? (exCnt / tot) * 100 : 0, exCnt, tot };
}

const mkExit = (fn) => ({ tr, b, i, curR, mfe, mae, cumFundR }) => (CHECKPOINTS_H.includes(b.h) && fn(tr, buildFeat(tr, i, curR, mfe, mae, cumFundR)) ? 'EXIT' : null);
const safeCfg = { maxOpen: 20, fsPct: 0.05, capPct: 0.025, minFl: 0, maxCapChg: null, rank: 'qv', fundCut: 5 };
const apexV2Cfg = { maxOpen: 20, fsPct: 0.05, capPct: 0.05, minFl: 50, maxCapChg: -20, rank: 'chg', fundCut: 5 };
const apex22Cfg = { maxOpen: 20, fsPct: 0.05, capPct: 0.05, minFl: 50, maxCapChg: -22, rank: 'chg', fundCut: 5 };

const rlFsAll   = mkExit((tr, x) => !tr.isCap && rFsAll.predict(x) < 0);
const rlFsNoChg = mkExit((tr, x) => !tr.isCap && rFsNoChg.predict(x) < 0);
const rlCapLog  = mkExit((tr, x) => tr.isCap && lCapPhys.predictProb(x) >= 0.35);
const rlCombo   = mkExit((tr, x) => tr.isCap ? lCapPhys.predictProb(x) >= 0.35 : rFsNoChg.predict(x) < 0);

console.log('=== RIDGE_FS_NOCHG vs RIDGE_FS_ALL vs LOGIT_CAP>=35% ON `SAFE_20S_C5` & `APEX_V2` ===');
for (const [bNm, cfg] of [['SAFE_20S_C5', safeCfg], ['APEX_V2(-20)', apexV2Cfg], ['APEX_V2(-22)', apex22Cfg]]) {
  console.log(`\n[${bNm}]`);
  for (const [rNm, rl] of [['STATIC', null], ['FS_ALL(<0%)', rlFsAll], ['FS_NOCHG(<0%)', rlFsNoChg], ['LOGIT_CAP>=35%', rlCapLog], ['CAP_L35+FS_NOCHG', rlCombo]]) {
    const a0 = runPort(tr21, cfg, 0, rl), a20 = runPort(tr21, cfg, 20, rl);
    const h0 = runPort(trH1, cfg, 0, rl), h20 = runPort(trH1, cfg, 20, rl);
    const n0 = runPort(trNew, cfg, 0, rl), n20 = runPort(trNew, cfg, 20, rl);
    console.log(`  ${rNm.padEnd(18)} | 21-24:$${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)}(S${a0.slPct.toFixed(0).padStart(2)}%) | H1:$${h0.eq.toFixed(0).padStart(4)}/$${h20.eq.toFixed(0).padStart(4)}(S${h0.slPct.toFixed(0).padStart(2)}%,x${h0.exCnt}) | New:$${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}(S${n0.slPct.toFixed(0).padStart(2)}%,x${n0.exCnt})`);
  }
}

console.log('\n=== 150-TRIAL RANDOM-EXIT NULL: `FS_ALL` & `FS_NOCHG` (FS-ONLY ON `SAFE_20S_C5`) ===');
for (const [rNm, rl] of [['FS_ALL(<0%)', rlFsAll], ['FS_NOCHG(<0%)', rlFsNoChg]]) {
  for (const [nm, ds] of [['H1_25', trH1], ['New223', trNew]]) {
    const tgt = runPort(ds, safeCfg, 0, rl), tgt20 = runPort(ds, safeCfg, 20, rl);
    const fsTot = Math.max(1, dedupTrs(ds).filter((t) => !t.isCap).length);
    const pEx = tgt.exCnt / fsTot / CHECKPOINTS_H.length;
    let seed = 4242; const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const n0 = [], n20 = [];
    for (let t = 0; t < 150; t++) {
      const rr = ({ tr, b }) => (!tr.isCap && CHECKPOINTS_H.includes(b.h) && rng() < pEx ? 'EXIT' : null);
      n0.push(runPort(ds, safeCfg, 0, rr).eq); n20.push(runPort(ds, safeCfg, 20, rr).eq);
    }
    const p0 = ((150 - n0.filter((x) => tgt.eq > x).length + 1) / 151).toFixed(3);
    const p20 = ((150 - n20.filter((x) => tgt20.eq > x).length + 1) / 151).toFixed(3);
    console.log(`  ${rNm.padEnd(14)} ${nm.padEnd(6)}: G0=$${tgt.eq.toFixed(0)} vs $${mean(n0).toFixed(0)} (p=${p0}) | G20=$${tgt20.eq.toFixed(0)} vs $${mean(n20).toFixed(0)} (p=${p20}) | ex=${tgt.exCnt}`);
  }
}

console.log('\n=== CHECKPOINT `H1_25` LOGIT_CAP>=35% + `APEX_V2` ON `30D 1M` (`14.26M` REAL BARS) ===');
const dir30 = path.join(CACHE, 'token_scanner_30d_1m_coins');
const enr30 = path.join(CACHE, 'token_scanner_30d_enriched');
const files30 = (await fs.readdir(dir30)).filter((f) => f.endsWith('.json')).sort();
const enrSet = new Set(await fs.readdir(enr30));
const btc30 = await readJson(path.join(dir30, 'BTCUSDT.json'));
const btcMap30 = new Map((btc30 || []).map((r) => [+r[0], +r[4]]));
const tC30 = new Map(), fC30 = new Map(), gC30 = new Map(), tr30 = [];
const valid30 = files30.filter((f) => enrSet.has(f) && !isExcludedResMomSymbol(f.replace('.json', '')));
const raw30 = [];
for (let i = 0; i < valid30.length; i += 20) {
  const ch = await Promise.all(valid30.slice(i, i + 20).map(async (f) => {
    const sym = f.replace('.json', '');
    const [m1, en] = await Promise.all([readJson(path.join(dir30, f)), readJson(path.join(enr30, f))]);
    if (!Array.isArray(m1) || m1.length < 3000) return null;
    const h1 = [];
    for (let j = 0; j < m1.length; j += 60) {
      const sl = m1.slice(j, j + 60); if (sl.length < 60) break;
      let hi = -Infinity, lo = Infinity, vol = 0, qv = 0;
      for (const b of sl) { if (+b[2] > hi) hi = +b[2]; if (+b[3] < lo) lo = +b[3]; vol += +b[5] || 0; qv += (+b[7] || +b[5] * +b[4] || 0); }
      h1.push([+sl[0][0], +sl[0][1], hi, lo, +sl.at(-1)[4], vol, qv]);
    }
    for (let k = 24; k < h1.length; k++) { const ts = h1[k][0], chg = (h1[k][4] - h1[k - 24][4]) / Math.max(1e-12, h1[k - 24][4]) * 100; tC30.set(ts, (tC30.get(ts) || 0) + 1); if (chg > 0) gC30.set(ts, (gC30.get(ts) || 0) + 1); if (chg <= -8) fC30.set(ts, (fC30.get(ts) || 0) + 1); }
    const fl = (Array.isArray(en?.funding) ? en.funding : []).map((x) => ({ t: +(x.fundingTime || x.t || x[0]), r: +(x.fundingRate ?? x.r ?? x[1]) })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t);
    return { sym, h1, fl };
  }));
  for (const c of ch) if (c) raw30.push(c);
}
const fl30At = (ts) => { const t = tC30.get(ts) || 0; return t ? ((fC30.get(ts) || 0) / t) * 100 : 0; };
const br30At = (ts) => { const t = tC30.get(ts) || 0; return t ? ((gC30.get(ts) || 0) / t) * 100 : 50; };
for (const { sym, h1, fl } of raw30) {
  const qvP = new Float64Array(h1.length + 1); for (let k = 0; k < h1.length; k++) qvP[k + 1] = qvP[k] + h1[k][6];
  let fi = 0;
  for (let k = 48; k < h1.length - 50; k++) {
    const ts = h1[k][0], cl = h1[k][4], r24 = h1[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
    const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
    const slc = []; for (let j = k - 48; j <= k; j++) { const b = h1[j]; slc.push({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }); }
    const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
    const bn = btcMap30.get(ts) || 0, b24 = btcMap30.get(ts - DAY_MS) || 0;
    const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
    const l3 = Math.max(...slc.slice(-3).map((c) => c.high)), p3 = Math.max(...slc.slice(-6, -3).map((c) => c.high));
    const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: l3 > p3 && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 });
    const code = res.state?.code; if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP')) continue;
    const ePx = h1[k + 1][1]; if (!(ePx > 0)) continue;
    const atr1h = calcAtr(slc, 14) || ePx * 0.03, isS = code === 'FLIP_SHORT';
    const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr1h * 4)), sl = isS ? ePx + dist : ePx - dist, tp = !isS ? ePx * 2 : 0;
    const tr = extractTradePaths(h1, k, fi, fl, ePx, isS, sl, tp, ts, btcMap30, fl30At, br30At, chg, (atr1h / ePx) * 50, !isS, 1);
    tr.sym = sym; tr.code = code; tr.qv = qv; tr.br = br30At(ts); tr.flushRate = fl30At(ts);
    tr30.push(tr);
  }
}
for (const [nm, cfg, rl] of [
  ['SAFE_20S_C5 BASE',         safeCfg, null],
  ['SAFE_20S_C5 + LOGIT_CAP35', safeCfg, rlCapLog],
  ['SAFE_20S_C5 + CAP+FS_NOCHG', safeCfg, rlCombo],
  ['APEX_V2(-20) BASE',        apexV2Cfg, null],
  ['APEX_V2(-20) + LOGIT_CAP35', apexV2Cfg, rlCapLog],
  ['APEX_V2(-22) BASE',        apex22Cfg, null],
  ['APEX_V2(-22) + LOGIT_CAP35', apex22Cfg, rlCapLog]
]) {
  const o = runPort(tr30, cfg, 0, rl);
  console.log(`  30d ${nm.padEnd(26)}: $${o.eq.toFixed(2)} (DD ${o.dd.toFixed(1)}%, SL ${o.slPct.toFixed(0)}%, ex ${o.exCnt}, n=${o.tot})`);
}

// Export strictly isolated pure-physics CAP SL-hazard logistic artifact (`2021-2024` ONLY!)
const artifact = {
  schema: 'wallet_a_exit_logit_v1',
  trainedOn: 'archive_2021_2024_1h (387 coins, 12h-deduped CAP br<55)',
  createdAt: new Date().toISOString(),
  nRows: capM.X.length,
  slRatePct: Number((mean(capM.ySl) * 100).toFixed(2)),
  checkpointsHours: CHECKPOINTS_H,
  threshold: 0.35,
  capSlHazardLogit: {
    features: lCapPhys.names,
    mu: lCapPhys.mu.map((x) => Number(x.toFixed(6))),
    sd: lCapPhys.sd.map((x) => Number(x.toFixed(6))),
    b0: Number(lCapPhys.b0.toFixed(6)),
    w: lCapPhys.w.map((x) => Number(x.toFixed(6)))
  },
  fsNoChgDiagOnly: {
    features: rFsNoChg.names,
    mu: rFsNoChg.mu.map((x) => Number(x.toFixed(6))),
    sd: rFsNoChg.sd.map((x) => Number(x.toFixed(6))),
    my: Number(rFsNoChg.my.toFixed(6)),
    w: rFsNoChg.w.map((x) => Number(x.toFixed(6)))
  }
};
await fs.writeFile(OUT_MODEL, JSON.stringify(artifact, null, 2) + '\n');
console.log(`\nSAVED isolated exit model -> ${OUT_MODEL}`);
