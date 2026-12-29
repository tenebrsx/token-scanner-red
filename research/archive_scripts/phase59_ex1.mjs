/**
 * PHASE 59 — STRICT BLIND OUT-OF-TIME & OUT-OF-UNIVERSE VERIFICATION (`329` COINS, `14.26M` `1m` BARS)
 *
 * Tests Phase 58's discoveries completely BLIND on `2026-11-26 -> 2026-12-26`:
 *   - Training (for ML): `phase54_events_18m.json` strictly `ts < 2026-11-23T00:00Z` (72h purge!)
 *     on 155 coins ONLY — NEVER sees Nov 26-Dec 26 OR the ~174 unseen coins!
 *   - Testing: ALL 329 coins (`token_scanner_30d_1m_coins`, 14.26M real 1m bars!)
 *     evaluated with `A_1M_REAL` (next-1m open, 1m SL-first gap-aware + 20bp stop-slip, funding, 0.12% RT)
 *     and `A_1M_TORT` (+45bp stop-slip, 0.25% RT).
 *
 * Checks:
 *   1. Exact SHORT `fundBps` bucket curve on 329 coins (does the 0.0 bp cliff repeat?!)
 *   2. Exact `hour % 8` funding-clock curve (`POST 0-3h` vs `PRE 4-7h` & `tick+6h`!)
 *   3. Exact `MoE GBDT noBigLoss` (live-scanner feature set, WITH vs WITHOUT `utcSin/utcCos`)
 *   4. Split across ALL 329 coins vs UNSEEN coins only (zero coin memorization!)
 *   5. Portfolio equity ($1,000 start, $100 x 3x, max 10 open) — REAL & TORTURE!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const K1M_DIR = path.join(CACHE, 'token_scanner_30d_1m_coins');
const ENR_DIR = path.join(CACHE, 'token_scanner_30d_enriched');
const BTC_DIR = path.join(CACHE, 'hires_s3', 'BTCUSDT');
const TRAIN_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const BAR15_MS = 15 * 60_000;
const MAX_HOLD_MIN = 480;
const PURGE_CUTOFF_MS = Date.UTC(2026, 10, 23); // 72h purge before 2026-11-26!
const ENTRY_STATES = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function lastAtOrBefore(arr, ts, getTs) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans >= 0 ? arr[ans] : null;
}

// 1) Load 18M training data strictly BEFORE 2026-11-23 (and track seen symbols!)
const { events: raw18m } = await readJson(TRAIN_PATH);
const seenSyms = new Set(raw18m.map((e) => e.sym));
function sim15m(ev) {
  const e = ev.nextOpen; if (!(e > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT';
  if ((isShort && e >= ev.sl) || (!isShort && e <= ev.sl)) return null;
  let sl = ev.sl, t1 = false, xp = null, cf = 0;
  for (let f = 0; f < Math.min(32, ev.fwd.length); f++) {
    const [o, hi, lo, cl, bf] = ev.fwd[f]; cf += bf;
    if (isShort ? hi >= sl : lo <= sl) { const fill = isShort ? Math.max(sl, o) : Math.min(sl, o); xp = isShort ? fill * 1.002 : fill * 0.998; break; }
    if (ev.tp2 > 0 && (isShort ? lo <= ev.tp2 : hi >= ev.tp2)) { xp = ev.tp2; break; }
    if (!t1 && ev.tp1 > 0 && (isShort ? lo <= ev.tp1 : hi >= ev.tp1)) { t1 = true; sl = e; }
    if (f === Math.min(32, ev.fwd.length) - 1) xp = cl;
  }
  const leg = (a, b) => (isShort ? (a - b) / a : (b - a) / a) * 100;
  const g = t1 ? 0.5 * leg(e, ev.tp1) + 0.5 * leg(e, xp) : leg(e, xp);
  return g + (isShort ? cf * 100 : -cf * 100) - 0.12;
}

// Shared live-scanner causal features (100% computable identically on BOTH 18M & 30d 1m!)
const SHARED_KEYS = [
  'score', 'slDistPct', 'chg24h', 'chg72h', 'logQv24', 'distLowAtr', 'distHighAtr',
  'fundBps', 'oiChg4h', 'btc1hPct', 'btcChg24', 'isShort', 'dirChg24', 'dirChg72',
  'dirFundBps', 'dirBtc24', 'chg24xOi', 'atrPosRatio'
];
const SHARED_KEYS_UTC = [...SHARED_KEYS, 'utcSin', 'utcCos'];

function mkFeatObj({ score, slDistPct, chg24h, chg72h, qv24, distLowAtr, distHighAtr, fundBps, oiChg4h, btc1hPct, btcChg24, dir, ts }) {
  const s = dir === 'SHORT' ? -1 : 1;
  const rad = (2 * Math.PI * new Date(ts).getUTCHours()) / 24;
  return {
    score, slDistPct, chg24h, chg72h, logQv24: qv24 > 0 ? Math.log10(qv24) : NaN,
    distLowAtr, distHighAtr, fundBps, oiChg4h, btc1hPct, btcChg24,
    isShort: s < 0 ? 1 : 0,
    dirChg24: Number.isFinite(chg24h) ? s * chg24h : NaN,
    dirChg72: Number.isFinite(chg72h) ? s * chg72h : NaN,
    dirFundBps: Number.isFinite(fundBps) ? s * fundBps : NaN,
    dirBtc24: Number.isFinite(btcChg24) ? s * btcChg24 : NaN,
    chg24xOi: (Number.isFinite(chg24h) && Number.isFinite(oiChg4h)) ? chg24h * oiChg4h : NaN,
    atrPosRatio: (Number.isFinite(distLowAtr) && Number.isFinite(distHighAtr)) ? distLowAtr / (distLowAtr + distHighAtr + 0.1) : NaN,
    utcSin: Math.sin(rad), utcCos: Math.cos(rad)
  };
}

const trainRows = [];
for (const e of raw18m) {
  if (e.code === 'CAPITULATION_FLIP' || e.ts >= PURGE_CUTOFF_MS) continue;
  const r = sim15m(e);
  if (r == null) continue;
  trainRows.push({
    code: e.code, day: new Date(e.ts).toISOString().slice(0, 10), retPct: r,
    f: mkFeatObj({ ...e, fundBps: Number.isFinite(e.fundRate) ? e.fundRate * 10_000 : NaN })
  });
}
console.log(`Train set (18M strictly < 2026-11-23, ${seenSyms.size} coins): n=${trainRows.length} NON-CAP events`);

function fitGbdt(X, y, wt, { nTrees = 25, lr = 0.04, minLeaf = 35, l2 = 25, seed = 42 } = {}) {
  const n = X.length, d = X[0].length;
  let rng = seed >>> 0; const rand = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
  const thrs = Array.from({ length: d }, (_, j) => {
    const vs = X.map((r) => r[j]).sort((a, b) => a - b); const out = [];
    for (let q = 1; q <= 9; q++) { const v = vs[Math.floor((q / 10) * (vs.length - 1))]; if (!out.length || v > out.at(-1)) out.push(v); }
    return out;
  });
  const wSum = wt.reduce((s, x) => s + x, 0) || n;
  const base = y.reduce((s, yi, i) => s + yi * wt[i], 0) / wSum;
  const pred = new Float64Array(n).fill(base), trees = [];
  for (let t = 0; t < nTrees; t++) {
    const grad = new Float64Array(n); for (let i = 0; i < n; i++) grad[i] = (y[i] - pred[i]) * wt[i];
    let bg = 1e-9, bj = -1, bt = 0, bl = 0, br = 0;
    for (let j = 0; j < d; j++) {
      if (rand() > 0.65) continue;
      for (const thr of thrs[j]) {
        let gL = 0, wL = 0, cL = 0, gR = 0, wR = 0, cR = 0;
        for (let i = 0; i < n; i++) { if (X[i][j] <= thr) { gL += grad[i]; wL += wt[i]; cL++; } else { gR += grad[i]; wR += wt[i]; cR++; } }
        if (cL < minLeaf || cR < minLeaf) continue;
        const gain = (gL * gL) / (wL + l2) + (gR * gR) / (wR + l2);
        if (gain > bg) { bg = gain; bj = j; bt = thr; bl = gL / (wL + l2); br = gR / (wR + l2); }
      }
    }
    if (bj < 0) break;
    trees.push({ j: bj, thr: bt, vL: bl * lr, vR: br * lr });
    for (let i = 0; i < n; i++) pred[i] += (X[i][bj] <= bt ? bl : br) * lr;
  }
  return (x) => { let z = base; for (const tr of trees) z += x[tr.j] <= tr.thr ? tr.vL : tr.vR; return z; };
}

function trainMoeEnsemble(keys, nSeeds = 10) {
  const modelsByState = {};
  for (const st of ['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG']) {
    const sub = trainRows.filter((r) => r.code === st);
    if (sub.length < 30) continue;
    const med = keys.map((k) => { const vs = sub.map((r) => r.f[k]).filter(Number.isFinite); return vs.length ? median(vs) : 0; });
    const X = sub.map((r) => keys.map((k, j) => Number.isFinite(r.f[k]) ? r.f[k] : med[j]));
    const y = sub.map((r) => (r.retPct <= -2 ? 0 : 1));
    const cnt = new Map(); for (const r of sub) cnt.set(r.day, (cnt.get(r.day) || 0) + 1);
    const wt = sub.map((r) => 1 / Math.sqrt(cnt.get(r.day) || 1));
    const fns = Array.from({ length: nSeeds }, (_, s) => fitGbdt(X, y, wt, { seed: (s + 1) * 37 + st.length * 11 }));
    modelsByState[st] = { med, fns, p50: 0, p65: 0 };
    const trPreds = X.map((xi) => mean(fns.map((fn) => fn(xi)))).sort((a, b) => a - b);
    modelsByState[st].p50 = trPreds[Math.floor(trPreds.length * 0.50)];
    modelsByState[st].p65 = trPreds[Math.floor(trPreds.length * 0.65)];
  }
  return (ev) => {
    const m = modelsByState[ev.code];
    if (!m) return { score: 0, pass50: false, pass65: false };
    const x = keys.map((k, j) => Number.isFinite(ev.f[k]) ? ev.f[k] : m.med[j]);
    const score = mean(m.fns.map((fn) => fn(x)));
    return { score, pass50: score >= m.p50, pass65: score >= m.p65 };
  };
}

const predNoUtc = trainMoeEnsemble(SHARED_KEYS, 10);
const predUtc = trainMoeEnsemble(SHARED_KEYS_UTC, 10);

// 2) Load BTC 1m and ALL 329 30d 1m coins
const t0 = Date.now();
const btcCloseByMin = new Map();
for (const f of (await fs.readdir(BTC_DIR)).filter((x) => x.endsWith('.json')).sort()) {
  const raw = await readJson(path.join(BTC_DIR, f));
  for (const r of raw?.klines1m || []) btcCloseByMin.set(Number(r[0]), Number(r[4]));
}

function cvdSlope(bars, n = 10) {
  const sub = bars.slice(-n); if (sub.length < 3) return 0;
  let buy = 0, tot = 0; for (const b of sub) { tot += b.volume || 0; buy += 2 * (b.takerBuy || 0) - (b.volume || 0); }
  return tot > 0 ? Math.max(-100, Math.min(100, (buy / tot) * 100)) : 0;
}
function calcAtr(bars, n = 14) {
  const s = [];
  for (let i = Math.max(1, bars.length - n); i < bars.length; i++) {
    const c = bars[i], p = bars[i - 1];
    s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  return s.length ? mean(s) : 0;
}

const files = (await fs.readdir(K1M_DIR)).filter((f) => f.endsWith('.json')).sort();
const testEvents = [];
let coinsOk = 0;
for (let i = 0; i < files.length; i += 12) {
  await Promise.all(files.slice(i, i + 12).map(async (f) => {
    const sym = f.replace('.json', '');
    if (isExcludedResMomSymbol(sym)) return;
    const [kRaw, enr] = await Promise.all([readJson(path.join(K1M_DIR, f)), readJson(path.join(ENR_DIR, f))]);
    const p1m = kRaw?.perp1m;
    if (!Array.isArray(p1m) || p1m.length < 2000) return;
    coinsOk++;
    const fundArr = Array.isArray(enr?.fundingArr) ? [...enr.fundingArr].sort((a, b) => a.time - b.time) : [];
    const oiArr = enr?.oi1h ? Object.entries(enr.oi1h).map(([t, v]) => [Number(t), Number(v)]).sort((a, b) => a[0] - b[0]) : [];
    const spotByTs = new Map((Array.isArray(enr?.spotCompact) ? enr.spotCompact : []).map((r) => [Number(r[0]), r]));

    const c15 = []; let cur = null;
    for (let j = 0; j < p1m.length; j++) {
      const [ts, o, h, l, c, v, tb] = p1m[j];
      const bucket = Math.floor(Number(ts) / BAR15_MS) * BAR15_MS;
      const on = Number(o), hn = Number(h), ln = Number(l), cn = Number(c), vn = Number(v || 0), tbn = Number(tb || 0);
      if (!cur || cur.ts !== bucket) { if (cur) c15.push(cur); cur = { ts: bucket, idxEnd: j, open: on, high: hn, low: ln, close: cn, volume: vn, takerBuy: tbn, qv: vn * cn }; }
      else { if (hn > cur.high) cur.high = hn; if (ln < cur.low) cur.low = ln; cur.close = cn; cur.volume += vn; cur.takerBuy += tbn; cur.qv += vn * cn; cur.idxEnd = j; }
    }
    if (cur) c15.push(cur);
    if (c15.length < 300) return;

    const qvPref = new Float64Array(c15.length + 1);
    for (let k = 0; k < c15.length; k++) qvPref[k + 1] = qvPref[k] + c15[k].qv;

    let fIdx = 0, oIdx = 0;
    for (let k = 288; k < c15.length - 1; k++) {
      const b = c15[k], ref24 = c15[k - 96].close, ref72 = c15[k - 288].close;
      if (!(b.close > 0 && ref24 > 0)) continue;
      const chg24h = ((b.close - ref24) / ref24) * 100;
      const chg72h = ref72 > 0 ? ((b.close - ref72) / ref72) * 100 : 0;
      const qv24 = qvPref[k + 1] - qvPref[k + 1 - 96];
      if (Math.abs(chg24h) < 8 || qv24 < 5_000_000) continue;
      const tsClose = Number(p1m[b.idxEnd][0]);
      while (fIdx + 1 < fundArr.length && fundArr[fIdx + 1].time <= tsClose) fIdx++;
      const fundRate = fundArr.length && fundArr[fIdx].time <= tsClose ? Number(fundArr[fIdx].rate || 0) : NaN;
      while (oIdx + 1 < oiArr.length && oiArr[oIdx + 1][0] <= tsClose - HOUR_MS) oIdx++;
      let oiChg = 0;
      if (oiArr.length && oiArr[oIdx][0] <= tsClose - HOUR_MS) {
        const oiPrev = lastAtOrBefore(oiArr, tsClose - 5 * HOUR_MS, (x) => x[0]);
        if (oiPrev && oiPrev[1] > 0) oiChg = Math.max(-30, Math.min(40, ((oiArr[oIdx][1] - oiPrev[1]) / oiPrev[1]) * 100));
      }
      const slice = c15.slice(k - 48, k + 1);
      const perpCvd = cvdSlope(slice, 10);
      let spotCvd = perpCvd, spTot = 0, spBuy = 0;
      for (let m = k - 9; m <= k; m++) { const sr = spotByTs.get(c15[m].ts); if (sr) { const sv = Number(sr[5] || 0), stb = Number(sr[7] || 0); spTot += sv; spBuy += 2 * stb - sv; } }
      if (spTot > 0) spotCvd = Math.max(-100, Math.min(100, (spBuy / spTot) * 100));
      const btcNow = btcCloseByMin.get(tsClose) || 0, btc1h = btcCloseByMin.get(tsClose - HOUR_MS) || 0, btc24 = btcCloseByMin.get(tsClose - DAY_MS) || 0;
      const btc1hPct = btcNow > 0 && btc1h > 0 ? ((btcNow - btc1h) / btc1h) * 100 : 0;
      const btcChg24 = btcNow > 0 && btc24 > 0 ? ((btcNow - btc24) / btc24) * 100 : 0;
      const recentVol = slice.slice(-6).reduce((s, c) => s + c.volume, 0);
      const priorVol = slice.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2;
      const volRatio = priorVol > 0 ? (recentVol - priorVol) / priorVol : 0;
      const last6High = Math.max(...slice.slice(-6).map((c) => c.high)), prev6High = Math.max(...slice.slice(-12, -6).map((c) => c.high));

      const res = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: b.close, change24hPct: chg24h, quoteVolume24h: qv24,
        candles: slice, fundingRate: Number.isFinite(fundRate) ? fundRate : 0, oiChangePct: oiChg,
        oiDivergenceBearish: last6High > prev6High && volRatio < -0.15,
        spotCvdSlope: spotCvd, perpCvdSlope: perpCvd,
        liqFlushDetected: chg24h <= -14 && volRatio > 1.0,
        hasOnChainData: false, btcRelativeStrengthPct: chg24h - btcChg24,
        pumpAgeLegs: chg24h > 55 ? 3 : chg24h > 25 ? 2 : 1
      });
      const code = res.state?.code;
      if (!ENTRY_STATES.has(code) || !res.tradePlan?.stopLoss || !res.tradePlan?.tp1 || !res.tradePlan?.tp2) continue;

      const atr = calcAtr(slice, 14) || b.close * 0.02;
      const lo24 = Math.min(...slice.slice(-48).map((c) => c.low)), hi24 = Math.max(...slice.slice(-48).map((c) => c.high));
      const distLowAtr = atr > 0 ? (b.close - lo24) / atr : 0;
      const distHighAtr = atr > 0 ? (hi24 - b.close) / atr : 0;
      const slDistPct = Math.abs(res.tradePlan.stopLoss - b.close) / b.close * 100;

      const startJ = b.idxEnd + 1, endJ = Math.min(p1m.length, startJ + MAX_HOLD_MIN);
      if (endJ - startJ < 5) continue;
      const fwdFund = new Float32Array(endJ - startJ);
      let ff = fIdx;
      for (let j = startJ; j < endJ; j++) {
        const mts = Number(p1m[j][0]);
        while (ff + 1 < fundArr.length && fundArr[ff + 1].time <= mts) { ff++; if (fundArr[ff].time > tsClose) fwdFund[j - startJ] += Number(fundArr[ff].rate || 0); }
      }
      const run1m = (feeRt, stopSlip) => {
        const isShort = res.tradePlan.direction === 'SHORT';
        const entry = Number(p1m[startJ][1]), sl = res.tradePlan.stopLoss, tp1 = res.tradePlan.tp1, tp2 = res.tradePlan.tp2;
        if (!(entry > 0) || (isShort && entry >= sl) || (!isShort && entry <= sl)) return null;
        let curSl = sl, tp1F = false, xp = entry, exitIdx = endJ - startJ - 1, cf = 0;
        for (let j = startJ; j < endJ; j++) {
          const [, o, h, l, c] = p1m[j]; const on = Number(o), hn = Number(h), ln = Number(l), cn = Number(c);
          cf += fwdFund[j - startJ];
          if (isShort ? hn >= curSl : ln <= curSl) { const base = isShort ? Math.max(curSl, on) : Math.min(curSl, on); xp = isShort ? base * (1 + stopSlip / 100) : base * (1 - stopSlip / 100); exitIdx = j - startJ; break; }
          if (isShort ? ln <= tp2 : hn >= tp2) { xp = tp2; exitIdx = j - startJ; break; }
          if (!tp1F && (isShort ? ln <= tp1 : hn >= tp1)) { tp1F = true; curSl = entry; }
          if (j === endJ - 1) xp = cn;
        }
        const leg = (e, x) => (isShort ? (e - x) / e : (x - e) / e) * 100;
        const gross = tp1F ? 0.5 * leg(entry, tp1) + 0.5 * leg(entry, xp) : leg(entry, xp);
        return { netPct: gross + (isShort ? cf * 100 : -cf * 100) - feeRt, pxOnly: gross - feeRt, exitTs: Number(p1m[startJ + exitIdx][0]) };
      };
      const mReal = run1m(0.12, 0.20), mTort = run1m(0.25, 0.45);
      if (!mReal || !mTort) continue;
      const fundBps = Number.isFinite(fundRate) ? fundRate * 10_000 : NaN;
      const f = mkFeatObj({ score: res.score || 0, slDistPct, chg24h, chg72h, qv24, distLowAtr, distHighAtr, fundBps, oiChg4h: oiChg, btc1hPct, btcChg24, dir: res.tradePlan.direction, ts: tsClose });
      testEvents.push({
        sym, unseen: !seenSyms.has(sym), ts: tsClose, hr8: new Date(tsClose).getUTCHours() % 8,
        code, dir: res.tradePlan.direction, fundBps, mReal, mTort, f
      });
    }
  }));
}
testEvents.sort((a, b) => a.ts - b.ts);
const nonCap = testEvents.filter((e) => e.code !== 'CAPITULATION_FLIP');
console.log(`30d 1m crypto-only: ${coinsOk} coins | ${testEvents.length} total (${nonCap.length} NON-CAP, ${nonCap.filter((e)=>e.unseen).length} on UNSEEN coins!) in ${((Date.now()-t0)/1000).toFixed(1)}s`);

function portStats(label, arr, key = 'mReal') {
  if (!arr.length) return console.log(`${label.padEnd(38)} | n=0`);
  const rets = arr.map((e) => e[key].netPct);
  const gP = rets.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const gN = Math.abs(rets.filter((x) => x < 0).reduce((s, x) => s + x, 0));
  let eq = 1000, pk = 1000, dd = 0, taken = 0; const open = [], act = new Set();
  for (const ev of arr) {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ev.ts) { eq += open[i].pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); act.delete(open[i].sym); open.splice(i, 1); }
    if (act.has(ev.sym) || open.length >= 10 || eq < 100) continue;
    act.add(ev.sym); taken++; open.push({ sym: ev.sym, exitTs: ev[key].exitTs, pnl: 300 * (ev[key].netPct / 100) });
  }
  for (const o of open) { eq += o.pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); }
  console.log(`${label.padEnd(38)} | sig=${String(arr.length).padStart(4)} | avg ${(mean(rets)>=0?'+':'')+mean(rets).toFixed(2)}% | px ${mean(arr.map((e)=>e[key].pxOnly)).toFixed(2)}% | PF ${(gN>0?gP/gN:0).toFixed(2)} | WR ${(rets.filter((x)=>x>0).length/rets.length*100).toFixed(1)}% | $1k->$${eq.toFixed(0)} (DD ${dd.toFixed(1)}%, tr=${taken})`);
}

console.log('\n=== 1. BLIND 30D 1M SHORT FUNDING BUCKET PROFILE (DOES THE 0.0 BP CLIFF SURVIVE?!) ===');
const sh = nonCap.filter((e) => e.dir === 'SHORT' && Number.isFinite(e.fundBps));
for (const [lo, hi] of [[-999, -15], [-15, -10], [-10, -5], [-5, -2], [-2, 0], [0, 0.6], [0.6, 1.2], [1.2, 5], [5, 15], [15, 999]]) {
  const s = sh.filter((e) => e.fundBps >= lo && e.fundBps < hi);
  console.log(`  [${String(lo).padStart(4)}, ${String(hi).padStart(4)}) bp | n=${String(s.length).padStart(3)} | avg ${(mean(s.map((e)=>e.mReal.netPct))>=0?'+':'')+mean(s.map((e)=>e.mReal.netPct)).toFixed(2).padStart(6)}% (px ${mean(s.map((e)=>e.mReal.pxOnly)).toFixed(2).padStart(6)}%)`);
}

console.log('\n=== 2. BLIND 30D 1M `hour % 8` CHECK (IS `tick+6h` STILL TOXIC?) ===');
for (let h8 = 0; h8 < 8; h8++) {
  const s = nonCap.filter((e) => e.hr8 === h8);
  console.log(`  tick+${h8}h (n=${String(s.length).padStart(3)}): avg ${(mean(s.map((e)=>e.mReal.netPct))>=0?'+':'')+mean(s.map((e)=>e.mReal.netPct)).toFixed(2)}%`);
}
const post = nonCap.filter((e) => e.hr8 < 4), pre = nonCap.filter((e) => e.hr8 >= 4);
console.log(`  POST (0-3h): avg ${mean(post.map((e)=>e.mReal.netPct)).toFixed(2)}% | PRE (4-7h): avg ${mean(pre.map((e)=>e.mReal.netPct)).toFixed(2)}%`);

console.log('\n=== 3. BLIND HEAD-TO-HEAD ON 30D 1M (`NON-CAP 8H`, TRAIN <= 2026-11-22 -> TEST 2026-11-26..12-26) ===');
portStats('BASE (all NON-CAP 8H, REAL)', nonCap, 'mReal');
portStats('RULE: SHORT [-10, 0) bp (REAL)', sh.filter((e) => e.fundBps >= -10 && e.fundBps < 0), 'mReal');
portStats('RULE: SHORT [-10, 0) bp UNSEEN', sh.filter((e) => e.unseen && e.fundBps >= -10 && e.fundBps < 0), 'mReal');
portStats('RULE: SHORT >= 0 bp (for contrast!)', sh.filter((e) => e.fundBps >= 0), 'mReal');
portStats('RULE: SHORT [-10,0) + ex tick+6h', sh.filter((e) => e.fundBps >= -10 && e.fundBps < 0 && e.hr8 !== 6), 'mReal');

const scoredNoUtc = nonCap.map((e) => ({ ...e, p: predNoUtc(e) }));
const scoredUtc = nonCap.map((e) => ({ ...e, p: predUtc(e) }));
portStats('ML MoE noUTC (train p50, REAL)', scoredNoUtc.filter((e) => e.p.pass50), 'mReal');
portStats('ML MoE noUTC (train p65, REAL)', scoredNoUtc.filter((e) => e.p.pass65), 'mReal');
portStats('ML MoE +UTC  (train p50, REAL)', scoredUtc.filter((e) => e.p.pass50), 'mReal');
portStats('ML MoE +UTC  (train p65, REAL)', scoredUtc.filter((e) => e.p.pass65), 'mReal');
portStats('ML MoE noUTC (p65, UNSEEN coins!)', scoredNoUtc.filter((e) => e.unseen && e.p.pass65), 'mReal');

console.log('\n=== 4. TORTURE COST (0.25% RT + 45 bp stop-slip, 30D 1M!) ===');
portStats('BASE (TORT)', nonCap, 'mTort');
portStats('RULE: SHORT [-10, 0) bp (TORT)', sh.filter((e) => e.fundBps >= -10 && e.fundBps < 0), 'mTort');
portStats('ML MoE noUTC (train p65, TORT)', scoredNoUtc.filter((e) => e.p.pass65), 'mTort');
portStats('ML MoE +UTC  (train p65, TORT)', scoredUtc.filter((e) => e.p.pass65), 'mTort');

console.log('
=== 5. EX-TOP1 / EX-TOP3 OUTLIER & SKIPPED-LOSER AUDIT ===');
const p65 = scoredNoUtc.filter((e) => e.p.pass65).sort((a, b) => b.mReal.netPct - a.mReal.netPct);
const p50 = scoredNoUtc.filter((e) => e.p.pass50).sort((a, b) => b.mReal.netPct - a.mReal.netPct);
const sk65 = scoredNoUtc.filter((e) => !e.p.pass65).sort((a, b) => a.mReal.netPct - b.mReal.netPct);
const baseS = [...nonCap].sort((a, b) => b.mReal.netPct - a.mReal.netPct);
console.log('P65 TOP 5:', p65.slice(0, 5).map((e) => e.sym + '(' + e.code + ',f=' + e.fundBps.toFixed(1) + 'bp,u=' + e.unseen + '):' + e.mReal.netPct.toFixed(2) + '%').join(' | '));
console.log('P65 BOT 5:', p65.slice(-5).map((e) => e.sym + ':' + e.mReal.netPct.toFixed(2) + '%').join(' | '));
console.log('SKIPPED WORST 5:', sk65.slice(0, 5).map((e) => e.sym + '(' + e.code + ',f=' + e.fundBps.toFixed(1) + 'bp):' + e.mReal.netPct.toFixed(2) + '%').join(' | '));
console.log('BASE  EX-TOP1: n=' + (baseS.length - 1) + ' avg=' + mean(baseS.slice(1).map((e) => e.mReal.netPct)).toFixed(2) + '% med=' + median(baseS.map((e) => e.mReal.netPct)).toFixed(2) + '% sum=' + baseS.slice(1).reduce((s, e) => s + e.mReal.netPct, 0).toFixed(1) + '%');
console.log('P50   EX-TOP1: n=' + (p50.length - 1) + ' avg=' + mean(p50.slice(1).map((e) => e.mReal.netPct)).toFixed(2) + '% med=' + median(p50.map((e) => e.mReal.netPct)).toFixed(2) + '% sum=' + p50.slice(1).reduce((s, e) => s + e.mReal.netPct, 0).toFixed(1) + '%');
console.log('P65   EX-TOP1: n=' + (p65.length - 1) + ' avg=' + mean(p65.slice(1).map((e) => e.mReal.netPct)).toFixed(2) + '% med=' + median(p65.map((e) => e.mReal.netPct)).toFixed(2) + '% sum=' + p65.slice(1).reduce((s, e) => s + e.mReal.netPct, 0).toFixed(1) + '%');
console.log('P65   EX-TOP3: n=' + (p65.length - 3) + ' avg=' + mean(p65.slice(3).map((e) => e.mReal.netPct)).toFixed(2) + '% sum=' + p65.slice(3).reduce((s, e) => s + e.mReal.netPct, 0).toFixed(1) + '%');
console.log('SK65  ALL    : n=' + sk65.length + ' avg=' + mean(sk65.map((e) => e.mReal.netPct)).toFixed(2) + '% med=' + median(sk65.map((e) => e.mReal.netPct)).toFixed(2) + '% sum=' + sk65.reduce((s, e) => s + e.mReal.netPct, 0).toFixed(1) + '% WR=' + (sk65.filter((e) => e.mReal.netPct > 0).length / sk65.length * 100).toFixed(1) + '%');
// Check win/loss separation by state!
for (const st of ['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG']) {
  const k = p65.filter((e) => e.code === st), sk = sk65.filter((e) => e.code === st);
  console.log('  ' + st.padEnd(13) + ' KEPT: n=' + k.length + ' avg=' + mean(k.map((e)=>e.mReal.netPct)).toFixed(2) + '% WR=' + (k.length?k.filter((e)=>e.mReal.netPct>0).length/k.length*100:0).toFixed(1) + '% | SKIPPED: n=' + sk.length + ' avg=' + mean(sk.map((e)=>e.mReal.netPct)).toFixed(2) + '% WR=' + (sk.length?sk.filter((e)=>e.mReal.netPct>0).length/sk.length*100:0).toFixed(1) + '%');
}
