/**
 * PHASE 86 — STRICTLY CAUSAL ML DYNAMIC EXIT OPTIMIZER FOR `WALLET A-LAB` (`2021–2024` -> BLIND `H1 2025` + `UNSEEN 223`)
 *
 * Trains ONLY on `2021–2024` (`387` coins, `4` years, zero peeking!).
 * Evaluates 100% BLIND on `H1 2025` (`15m`, `155` coins) AND `UNSEEN 223` (`223` new listings)!
 * Tests:
 *   - Static `48h HOLD` baseline
 *   - Naive exit rules (`BE+15%`, `BE+25%`, `TRAIL 50%`, `TRAIL 15pp`, `RED_CUT_24h`, `TP_FS_25%`)
 *   - **ML L2 Ridge Regression** predicting `E[r(t -> 48h) - exitFee | state_t]`
 *   - **ML Regularized Depth-2 GBDT** (60 trees, lr=0.05, minLeaf=40)
 * Evaluates BOTH per-trade EV (`SL%`, `avgR`) AND portfolio equity (`SAFE_20S_C5`, `SAFE_20S_F50`, `SAFE_7Y`) under `G0` & `GAP+20%`!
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

const FEAT_NAMES = ['curR', 'mfe', 'mae', 'giveback', 'fracTime', 'mom4h', 'slLeft', 'chg24Entry', 'atrPct', 'fundBps0', 'curFundDir', 'cumFundR', 'flushNow', 'dFlush', 'btcSinceDir', 'isCap'];
const CHECKPOINTS_H = [4, 8, 12, 16, 20, 24, 30, 36];

function extractTradePaths(kl, k, fi, fl, ePx, isS, sl, tp, ts, btcMap, flushAt, chg, atrPct, isCap, stepBars = 1) {
  // Returns array of hourly bars (len <= 48): { o, h, l, c, ts, cf, curFund, fl, btc }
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
    bars.push({ h, o: op, hPx: hi, lPx: lo, c: cl, ts: bts, cf, curFund, fl: flushAt(bts), btcDir: isS ? -btcRet : btcRet });
  }
  return { sym: '', ts, isS, isCap, ePx, sl, tp, bars, chg, atrPct, fundBps0: (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 1e4, flush0: flushAt(ts), btc0 };
}

function buildFeat(tr, hIdx, curR, mfe, mae, cumFundR) {
  const b = tr.bars[hIdx];
  const prevC = hIdx >= 4 ? tr.bars[hIdx - 4].c : tr.ePx;
  const mom4h = prevC > 0 ? (tr.isS ? (prevC - b.c) / prevC : (b.c - prevC) / prevC) * 100 : 0;
  const slLeft = tr.isS ? ((tr.sl - b.c) / tr.ePx) * 100 : ((b.c - tr.sl) / tr.ePx) * 100;
  return [
    curR, mfe, mae, mfe - curR, b.h / 48, mom4h, slLeft,
    tr.chg, tr.atrPct, tr.fundBps0, (tr.isS ? b.curFund : -b.curFund) * 1e4, cumFundR,
    b.fl, b.fl - tr.flush0, b.btcDir, tr.isCap ? 1 : 0
  ];
}

function simStatic(tr, gap = 0, rule = null) {
  let sl = tr.sl, mfe = 0, mae = 0, beArmed = false;
  for (let i = 0; i < tr.bars.length; i++) {
    const b = tr.bars[i];
    const fav = tr.isS ? (tr.ePx - b.lPx) / tr.ePx * 100 : (b.hPx - tr.ePx) / tr.ePx * 100;
    const adv = tr.isS ? (b.hPx - tr.ePx) / tr.ePx * 100 : (tr.ePx - b.lPx) / tr.ePx * 100;
    if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
    if (tr.isS ? b.hPx >= sl : b.lPx <= sl) {
      const xp = tr.isS ? Math.max(sl, b.o) * (1 + (gap > 0 ? 0.5 + gap : 0.2) / 100) : Math.min(sl, b.o) * (1 - (gap > 0 ? 0.5 + gap : 0.2) / 100);
      const r = (tr.isS ? (tr.ePx - xp) / tr.ePx : (xp - tr.ePx) / tr.ePx) * 100 + (tr.isS ? b.cf : -b.cf) * 100 - (gap > 0 ? 0.50 : 0.12);
      return { r, exitTs: b.ts, reason: beArmed ? 'BE' : 'SL' };
    }
    if (tr.tp > 0 && b.hPx >= tr.tp) {
      return { r: 100 - b.cf * 100 - (gap > 0 ? 0.45 : 0.09), exitTs: b.ts, reason: 'TP100' };
    }
    if (rule) {
      const curR = (tr.isS ? (tr.ePx - b.c) / tr.ePx : (b.c - tr.ePx) / tr.ePx) * 100;
      const out = rule({ tr, b, i, curR, mfe, mae, cumFundR: (tr.isS ? b.cf : -b.cf) * 100, sl });
      if (out === 'EXIT') {
        const r = curR + (tr.isS ? b.cf : -b.cf) * 100 - (gap > 0 ? 0.50 : 0.12);
        return { r, exitTs: b.ts, reason: 'RULE_EXIT' };
      }
      if (out === 'BE' && !beArmed) { sl = tr.ePx; beArmed = true; }
    }
    if (i === tr.bars.length - 1) {
      const r = (tr.isS ? (tr.ePx - b.c) / tr.ePx : (b.c - tr.ePx) / tr.ePx) * 100 + (tr.isS ? b.cf : -b.cf) * 100 - (gap > 0 ? 0.50 : 0.12);
      return { r, exitTs: b.ts, reason: 'TIME' };
    }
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
      const tr = extractTradePaths(kl, k, fi, fl, ePx, isS, sl, tp, ts, btcMap, flushAt, chg, (atr1h / ePx) * 50, !isS, 1);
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
      const tr = extractTradePaths(kl, k, fi, fl, ePx, isS, sl, tp, ts, btcMap, flushAt, chg, (atr / ePx) * 100, !isS, 4);
      tr.sym = sym; tr.code = code; tr.qv = qv; tr.br = brAt(ts); tr.flushRate = flushAt(ts);
      trs.push(tr);
    }
  }
  trs.sort((a, b) => a.ts - b.ts);
  return trs;
}

// ---------- PURE JS L2 RIDGE REGRESSION ----------
function fitRidge(X, y, lambda = 200) {
  const n = X.length, p = X[0].length;
  const mu = Array.from({ length: p }, (_, j) => mean(X.map(r => r[j])));
  const sd = Array.from({ length: p }, (_, j) => Math.max(1e-6, std(X.map(r => r[j]))));
  const my = mean(y);
  const A = Array.from({ length: p }, () => new Float64Array(p));
  const b = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    const z = X[i].map((v, j) => Math.max(-5, Math.min(5, (v - mu[j]) / sd[j])));
    const yi = y[i] - my;
    for (let j = 0; j < p; j++) { b[j] += z[j] * yi; for (let k = j; k < p; k++) A[j][k] += z[j] * z[k]; }
  }
  for (let j = 0; j < p; j++) { A[j][j] += lambda; for (let k = 0; k < j; k++) A[j][k] = A[k][j]; }
  // Gauss-Jordan
  const aug = A.map((row, j) => [...row, b[j]]);
  for (let i = 0; i < p; i++) {
    let piv = i; for (let r = i + 1; r < p; r++) if (Math.abs(aug[r][i]) > Math.abs(aug[piv][i])) piv = r;
    [aug[i], aug[piv]] = [aug[piv], aug[i]];
    const d = aug[i][i] || 1e-9; for (let c = i; c <= p; c++) aug[i][c] /= d;
    for (let r = 0; r < p; r++) if (r !== i) { const f = aug[r][i]; for (let c = i; c <= p; c++) aug[r][c] -= f * aug[i][c]; }
  }
  const w = aug.map((row) => row[p]);
  return { mu, sd, my, w, predict: (x) => my + x.reduce((s, v, j) => s + Math.max(-5, Math.min(5, (v - mu[j]) / sd[j])) * w[j], 0) };
}

// ---------- PURE JS SHALLOW DEPTH-2 GBDT (regression) ----------
function fitBestSplit(X, res, idx, featList, minLeaf = 50) {
  let best = null;
  for (const j of featList) {
    const pairs = idx.map(i => [X[i][j], res[i]]).sort((a, b) => a[0] - b[0]);
    const totN = pairs.length; if (totN < 2 * minLeaf) continue;
    let totS = 0; for (const [, r] of pairs) totS += r;
    let lS = 0;
    const step = Math.max(1, Math.floor(totN / 24));
    for (let s = minLeaf; s < totN - minLeaf; s += step) {
      for (let q = Math.max(0, s - step); q < s; q++) lS += pairs[q][1];
      if (pairs[s][0] === pairs[s - 1][0]) continue;
      const rS = totS - lS, rN = totN - s;
      const score = (lS * lS) / s + (rS * rS) / rN;
      if (!best || score > best.score) best = { j, thr: 0.5 * (pairs[s - 1][0] + pairs[s][0]), score };
    }
  }
  return best;
}
function fitGbdt(X, y, nTrees = 50, lr = 0.05, minLeaf = 60) {
  const n = X.length, p = X[0].length, feats = Array.from({ length: p }, (_, i) => i);
  const base = mean(y), pred = new Float64Array(n).fill(base), res = new Float64Array(n);
  const allIdx = Array.from({ length: n }, (_, i) => i);
  const trees = [];
  for (let t = 0; t < nTrees; t++) {
    for (let i = 0; i < n; i++) res[i] = y[i] - pred[i];
    const sp0 = fitBestSplit(X, res, allIdx, feats, minLeaf);
    if (!sp0) break;
    const L = [], R = []; for (const i of allIdx) (X[i][sp0.j] <= sp0.thr ? L : R).push(i);
    const spL = fitBestSplit(X, res, L, feats, minLeaf);
    const spR = fitBestSplit(X, res, R, feats, minLeaf);
    const mkLeaf = (ix) => ix.length ? lr * mean(ix.map(i => res[i])) : 0;
    const node = { j: sp0.j, thr: sp0.thr };
    if (spL) { const LL = L.filter(i=>X[i][spL.j]<=spL.thr), LR = L.filter(i=>X[i][spL.j]>spL.thr); node.L = { j: spL.j, thr: spL.thr, l: mkLeaf(LL), r: mkLeaf(LR) }; } else node.l = mkLeaf(L);
    if (spR) { const RL = R.filter(i=>X[i][spR.j]<=spR.thr), RR = R.filter(i=>X[i][spR.j]>spR.thr); node.R = { j: spR.j, thr: spR.thr, l: mkLeaf(RL), r: mkLeaf(RR) }; } else node.r = mkLeaf(R);
    trees.push(node);
    for (let i = 0; i < n; i++) pred[i] += evalTree(node, X[i]);
  }
  return { base, trees, predict: (x) => base + trees.reduce((s, tr) => s + evalTree(tr, x), 0) };
}
const evalTree = (nd, x) => { const br = x[nd.j] <= nd.thr ? (nd.L ? (x[nd.L.j] <= nd.L.thr ? nd.L.l : nd.L.r) : nd.l) : (nd.R ? (x[nd.R.j] <= nd.R.thr ? nd.R.l : nd.R.r) : nd.r); return br; };

const [tr21, trH1, trNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  loadH1_25(),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'))
]);

// Build strictly causal training matrix ONLY from 12h-deduped `2021–2024` trades!
function dedupTrs(trs) { const last = new Map(), out = []; for (const t of trs) { const k = `${t.code}:${t.sym}`; if (t.ts - (last.get(k) || 0) < 12 * HOUR_MS) continue; last.set(k, t.ts); out.push(t); } return out; }
const X = [], y = [];
for (const tr of dedupTrs(tr21)) {
  const baseOut = simStatic(tr, 0, null);
  let mfe = 0, mae = 0;
  for (let i = 0; i < tr.bars.length; i++) {
    const b = tr.bars[i];
    if (b.ts >= baseOut.exitTs) break; // strictly alive BEFORE eventual exit!
    const fav = tr.isS ? (tr.ePx - b.lPx) / tr.ePx * 100 : (b.hPx - tr.ePx) / tr.ePx * 100;
    const adv = tr.isS ? (b.hPx - tr.ePx) / tr.ePx * 100 : (tr.ePx - b.lPx) / tr.ePx * 100;
    if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
    if (!CHECKPOINTS_H.includes(b.h)) continue;
    const curR = (tr.isS ? (tr.ePx - b.c) / tr.ePx : (b.c - tr.ePx) / tr.ePx) * 100;
    const cumFundR = (tr.isS ? b.cf : -b.cf) * 100;
    const exitNowR = curR + cumFundR - 0.12;
    const remR = Math.max(-45, Math.min(60, baseOut.r - exitNowR));
    X.push(buildFeat(tr, i, curR, mfe, mae, cumFundR));
    y.push(remR);
  }
}
console.log(`Training ML Exit models strictly on 2021-2024: ${X.length} causal checkpoint rows (mean remR = ${mean(y).toFixed(2)}%)`);
const ridge = fitRidge(X, y, 500);
console.log('Top Ridge weights (standardized, + = HOLD, - = EXIT NOW):');
FEAT_NAMES.map((n, j) => [n, ridge.w[j]]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 8).forEach(([n, w]) => console.log(`  ${n.padEnd(14)} : ${w >= 0 ? '+' : ''}${w.toFixed(3)}`));
const gbdt = fitGbdt(X, y, 50, 0.05, 80);

function runPort(trs, { maxOpen = 20, pctEq = 0.05, capWt = 0.5, skipBr = 55, minFlush = 0, maxCapChg = null, gap = 0, rule = null } = {}) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), slCnt = 0, exCnt = 0, tot = 0;
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (d >= 15) brk = true; else if (d <= 7.5) brk = false; cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1); } };
  for (const tr of trs) {
    fl(tr.ts);
    const isC = tr.isCap;
    if (isC && skipBr > 0 && tr.br >= skipBr) continue;
    if (isC && minFlush > 0 && tr.flushRate < minFlush) continue;
    if (isC && maxCapChg !== null && tr.chg > maxCapChg) continue;
    if (act.has(tr.sym) || (cd.get(tr.sym) || 0) > tr.ts || open.length >= maxOpen) continue;
    const m = eq * pctEq * (isC ? capWt : 1.0) * (brk ? 0.5 : 1.0);
    if (eq - open.reduce((s, o) => s + o.m, 0) < m || m < 10) continue;
    const o = simStatic(tr, gap, rule);
    if (o.reason === 'SL') slCnt++; if (o.reason === 'RULE_EXIT' || o.reason === 'BE') exCnt++; tot++;
    act.add(tr.sym); open.push({ sym: tr.sym, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)) });
  }
  fl(1e15);
  return { eq, dd, slPct: tot ? (slCnt / tot) * 100 : 0, exPct: tot ? (exCnt / tot) * 100 : 0, tot };
}

const RULES = [
  ['STATIC 48h HOLD (Base)',   null],
  ['RULE BE @ +15%',           ({ mfe }) => (mfe >= 15 ? 'BE' : null)],
  ['RULE BE @ +25%',           ({ mfe }) => (mfe >= 25 ? 'BE' : null)],
  ['RULE TRAIL 50% (mfe≥20%)', ({ mfe, curR }) => (mfe >= 20 && curR <= 0.5 * mfe ? 'EXIT' : null)],
  ['RULE TRAIL 15pp (mfe≥25)', ({ mfe, curR }) => (mfe >= 25 && mfe - curR >= 15 ? 'EXIT' : null)],
  ['RULE RED_CUT 24h (<-10%)', ({ b, curR }) => (b.h === 24 && curR < -10 ? 'EXIT' : null)],
  ['RULE FS_TP +25%',          ({ tr, curR }) => (!tr.isCap && curR >= 25 ? 'EXIT' : null)],
  ['ML RIDGE exit (< 0%)',     ({ tr, b, i, curR, mfe, mae, cumFundR }) => (CHECKPOINTS_H.includes(b.h) && ridge.predict(buildFeat(tr, i, curR, mfe, mae, cumFundR)) < 0 ? 'EXIT' : null)],
  ['ML RIDGE exit (< -2%)',    ({ tr, b, i, curR, mfe, mae, cumFundR }) => (CHECKPOINTS_H.includes(b.h) && ridge.predict(buildFeat(tr, i, curR, mfe, mae, cumFundR)) < -2 ? 'EXIT' : null)],
  ['ML GBDT  exit (< 0%)',     ({ tr, b, i, curR, mfe, mae, cumFundR }) => (CHECKPOINTS_H.includes(b.h) && gbdt.predict(buildFeat(tr, i, curR, mfe, mae, cumFundR)) < 0 ? 'EXIT' : null)],
  ['ML GBDT  exit (< -2%)',    ({ tr, b, i, curR, mfe, mae, cumFundR }) => (CHECKPOINTS_H.includes(b.h) && gbdt.predict(buildFeat(tr, i, curR, mfe, mae, cumFundR)) < -2 ? 'EXIT' : null)]
];

for (const [bookLbl, bCfg] of [
  ['SAFE_20S_C5 (br<55)', { maxOpen: 20, pctEq: 0.05, capWt: 0.5, skipBr: 55 }],
  ['SAFE_7Y_10S (10%×10s,CAP.5)', { maxOpen: 10, pctEq: 0.10, capWt: 0.5, skipBr: 55 }],
  ['APEX_F50D20 (fl≥50, ≤-20%)', { maxOpen: 20, pctEq: 0.05, capWt: 0.5, skipBr: 55, minFlush: 50, maxCapChg: -20 }]
]) {
  console.log(`\n=== BLIND OOS EXIT OPTIMIZER ON ${bookLbl} (ML trained ONLY on 2021-2024!) ===`);
  console.log(`${'Rule'.padEnd(28)} | ${'21-24(IS) G0/G20'.padEnd(18)} | ${'H1_25(BLIND) G0/G20'.padEnd(20)} | New223(BLIND) G0/G20 (ex%)`);
  for (const [nm, rl] of RULES) {
    const a0 = runPort(tr21, { ...bCfg, gap: 0, rule: rl }), a20 = runPort(tr21, { ...bCfg, gap: 20, rule: rl });
    const h0 = runPort(trH1, { ...bCfg, gap: 0, rule: rl }), h20 = runPort(trH1, { ...bCfg, gap: 20, rule: rl });
    const n0 = runPort(trNew, { ...bCfg, gap: 0, rule: rl }), n20 = runPort(trNew, { ...bCfg, gap: 20, rule: rl });
    console.log(`${nm.padEnd(28)} | $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)}(D${a0.dd.toFixed(0).padStart(2)}%) | $${h0.eq.toFixed(0).padStart(4)}/$${h20.eq.toFixed(0).padStart(4)}(D${h0.dd.toFixed(0).padStart(2)}%,S${h0.slPct.toFixed(0)}%) | $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}(D${n0.dd.toFixed(0).padStart(2)}%,x${n0.exPct.toFixed(0)}%)`);
  }
}
