/**
 * PHASE 115 — FORENSIC ZERO-BIAS DESTROYER AUDIT ON `V5 + OVL 30% ARMOR_V5_TR50`
 *
 * Actively tries to KILL our own `$794,541` result across 6 deadly biases:
 *   B1. TRUE DAILY MARK-TO-MARKET (using hourly `snaps` at 23:00Z, NOT lump-sum `exitDay` booking!)
 *   B2. STRICT CAUSAL `t-1` `u_open` + `PRE-RESERVED` `70/30` (`0.70*V5 + 0.30`-capped `ARMOR`, ZERO look-ahead!)
 *   B3. ZERO-TUNING ABLATION (`PLAIN BASE`: no ARMOR, no SOFT35, no TR50, no MON_V2!) vs `ARMOR_20S_TR50`
 *   B4. TRUE BLIND `H1 2025` (`2025-01 → 2025-06`, `155c 15m` + `763c mega_7y V5` — NEVER used in tuning!)
 *   B5. EXTREME REMOVAL: `EX-TOP-3-DAYS`, `EX-TOP-10-DAYS`, `EX-TOP-10-COINS`, `EX-OCT-2025`, `100bp` entry slip!
 *   B6. `DSR (M = 200 trials)` + `5,000`-path Paired Block Bootstrap (`P(OVL30 beats V5)` on `SR` & `Eq`!)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const { trades: raw18 } = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase97_1m_monitor_data.json'), 'utf8'));
const v5Raw18 = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_v5_18m_daily.json'), 'utf8'));
const HOUR_MS = 3_600_000, DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const corr = (x, y) => { const mx = mean(x), my = mean(y); let n = 0, dx = 0, dy = 0; for (let i = 0; i < x.length; i++) { const a = x[i] - mx, b = y[i] - my; n += a * b; dx += a * a; dy += b * b; } return dx > 0 && dy > 0 ? n / Math.sqrt(dx * dy) : 0; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function predV2(t, s) {
  const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8)));
  const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]];
  let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i];
  return sig(z);
}
// Normal CDF approximation (Abramowitz & Stegun) for Deflated Sharpe Ratio (DSR)
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
function computeDSR(rs, M = 200) {
  const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0 || n < 30) return { sr: 0, dsr: 0 };
  const srD = mu / sd, srAnn = srD * Math.sqrt(365);
  const sk = mean(rs.map((r) => ((r - mu) / sd) ** 3));
  const ku = mean(rs.map((r) => ((r - mu) / sd) ** 4));
  const g = 0.5772156649;
  const invN = (p) => { // rough rational approx
    const a = Math.sqrt(-2 * Math.log(1 - p));
    return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a);
  };
  const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E)));
  const denom = Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD));
  const z = ((srD - sr0D) * Math.sqrt(n - 1)) / denom;
  return { sr: srAnn, dsr: normCdf(z) * 100, skew: sk, kurt: ku };
}

// ---------- 1. `V5` ACROSS `2021-01-01 → 2025-06-30` (INCLUDES BLIND `H1 2025`!) ----------
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), p1Syms = [], fundBySym = {}, btc1d = new Map();
for (const r of await readJson(path.join(P1D, 'BTCUSDT.json')) || []) btc1d.set(+r[0], +r[4]);
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  p1Syms.push(sym);
  for (const r of arr) { const t = +r[0]; if (!dayData.has(t)) dayData.set(t, new Map()); dayData.get(t).set(sym, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 }); }
  const rf = await readJson(path.join(FUND, f)); const mp = new Map();
  if (Array.isArray(rf)) for (const e of rf) { const t = Math.floor(+e[0] / DAY) * DAY; mp.set(t, (mp.get(t) || 0) + +e[1]); }
  fundBySym[sym] = mp;
}
const v5DaysAll = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2021, 0, 1) && d <= Date.UTC(2025, 5, 30));
const configs = [{ tr: 7, q: 0.15, wt: 0.5 }, { tr: 3, q: 0.10, wt: 0.5 }];
const slotsArr = configs.map((c) => Array.from({ length: c.tr }, () => []));
const v5MapAll = new Map();
for (let di = 0; di < v5DaysAll.length; di++) {
  const d = v5DaysAll[di];
  const dl = []; for (let k = 28; k >= 1; k--) dl.push(new Date(d - k * DAY).toISOString().slice(0, 10));
  const btcC = []; for (let k = 25; k >= 1; k--) { const c = btc1d.get(d - k * DAY); if (c > 0) btcC.push(c); }
  const pool = [];
  for (const sym of p1Syms) {
    const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3e6) continue;
    let qv7 = 0, qn = 0; const cvd = {}, clv = {}, cs = [], hs = [];
    for (let k = 28; k >= 1; k--) { const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue; const dk = new Date(hd).toISOString().slice(0, 10); cvd[dk] = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : null; clv[dk] = b.h > b.l ? (2 * b.c - b.h - b.l) / (b.h - b.l) : null; cs.push(b.c); hs.push(b.h); if (k <= 7) { qv7 += b.qv; qn++; } }
    if (cs.length < 18) continue;
    pool.push({ symbol: sym, price: yb.c, closes: cs, highs: hs, qv7Avg: qv7 / qn, dailyCvdByDay: cvd, dailyClvByDay: clv });
  }
  pool.sort((a, b) => b.qv7Avg - a.qv7Avg);
  let dayTo = 0; const top75 = pool.slice(0, 75);
  for (let ci = 0; ci < configs.length; ci++) {
    const { tr, q, wt } = configs[ci], slot = di % tr, prev = slotsArr[ci][slot];
    const rk = computeP1Rankings(top75, dl, { btcCloses: btcC, betaHedge: false, quantileFrac: q, bufferQuantileFrac: 0.25, clvWeight: 0.15, rvFloorPct: 3.0, shortRet7ZCap: -1.5, shortDeferMode: 'cash', prevLongSyms: prev.filter((l) => l.side === 'LONG').map((l) => l.sym), prevShortSyms: prev.filter((l) => l.side === 'SHORT').map((l) => l.sym) });
    const pW = new Map(prev.map((l) => [`${l.side}:${l.sym}`, l])), nxt = [];
    for (const l of [...rk.longs, ...rk.shorts]) {
      const k = `${l.side}:${l.symbol}`, p = pW.get(k), w = Math.abs(l.sideWeight) / tr;
      if (p) { dayTo += wt * Math.abs(w - p.w); nxt.push({ ...p, w }); pW.delete(k); }
      else { dayTo += wt * w; const b0 = dayData.get(d)?.get(l.symbol); nxt.push({ sym: l.symbol, side: l.side, w, entry: b0?.o || l.price, tpPct: l.side === 'SHORT' ? Math.max(15, Math.min(55, l.rv20Pct * 6)) : 0, lastC: b0?.o || l.price }); }
    }
    for (const p of pW.values()) dayTo += wt * p.w;
    slotsArr[ci][slot] = nxt;
  }
  let dr = -dayTo * 0.0007;
  for (let ci = 0; ci < configs.length; ci++) {
    const cwt = configs[ci].wt;
    for (let s = 0; s < configs[ci].tr; s++) {
      const keep = [];
      for (const l of slotsArr[ci][s]) {
        const b = dayData.get(d)?.get(l.sym); if (!b || !(b.o > 0) || !(b.c > 0)) { keep.push(l); continue; }
        const f = fundBySym[l.sym]?.get(d) || 0, effW = l.w * cwt;
        if (l.side === 'SHORT') {
          if (b.h >= l.entry * 2) { dr += effW * ((l.lastC - Math.max(l.entry * 2, b.o)) / l.entry - 0.0007 + f); continue; }
          if (l.tpPct > 0 && b.l <= l.entry * (1 - l.tpPct / 100)) { dr += effW * ((l.lastC - l.entry * (1 - l.tpPct / 100)) / l.entry - 0.0007 + f); continue; }
          dr += effW * ((l.lastC - b.c) / l.entry + f); l.lastC = b.c;
        } else {
          dr += effW * ((b.c - l.lastC) / l.lastC - f); l.lastC = b.c;
          if (b.c <= l.entry * 0.5) { dr -= effW * 0.0007; continue; }
        }
        keep.push(l);
      }
      slotsArr[ci][s] = keep;
    }
  }
  v5MapAll.set(new Date(d).toISOString().slice(0, 10), dr);
}
const v5Map18 = new Map(v5Raw18.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));

// ---------- 2. LOAD `2021-24`, BLIND `H1 2025`, AND `18M 1m` ----------
async function extractFromLd(ld, btcM) {
  const fC = new Map(), gC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
  const flAt = (ts) => { const t = tC.get(ts) || 0; return t ? (fC.get(ts) || 0) / t * 100 : 0; };
  const brAt = (ts) => { const t = tC.get(ts) || 0; return t ? (gC.get(ts) || 0) / t * 100 : 50; };
  const trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 48; k < kl.length - 74; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = (cl - r24) / r24 * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
      if (ts - (last[code] || 0) < HOUR_MS) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03;
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex72 = null; const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav;
        const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) {
          const xp = isS ? Math.max(sl, o) : Math.min(sl, o);
          const pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100;
          if (!ex48) ex48 = { pxR, fAcc, bts, re: 'S' }; ex72 = { pxR, fAcc, bts, re: 'S' }; break;
        }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T' }; ex72 = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100;
        snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]);
        if (f === 48) ex48 = { pxR: curR, fAcc, bts, re: 'E' };
        if (f === 72) ex72 = { pxR: curR, fAcc, bts, re: 'E' };
      }
      if (!ex48) continue;
      trs.push({ sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}
async function load1h21() {
  const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding');
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const ld = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 180 || !Array.isArray(fl)) return null;
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  return extractFromLd(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]])));
}
async function loadH1_25() {
  const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
  const symMonths = new Map();
  for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!symMonths.has(m[1])) symMonths.set(m[1], []); symMonths.get(m[1]).push({ dir, mo: m[2] }); } }
  const syms = [...symMonths.keys()].filter((s) => symMonths.get(s).length >= 3).sort();
  const agg1h = (csv) => { const map = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR_MS) * HOUR_MS, ex = map.get(hk); if (!ex) map.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...map.values()].sort((a, b) => a[0] - b[0]); };
  const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; };
  const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1h(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]);
  const ld = [];
  for (let i = 0; i < syms.length; i += 12) {
    const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => {
      const bMap = new Map(), fl = [];
      for (const { dir, mo } of symMonths.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1h(kc)) bMap.set(r[0], r); fl.push(...parseF(fc)); }
      const kl = [...bMap.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 180 ? { sym, kl, fl } : null;
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  return extractFromLd(ld, btcM);
}

const [t21, tH1] = await Promise.all([load1h21(), loadH1_25()]);
const t18 = raw18.map((t) => ({
  sym: t.sym, ts: t.ts, code: t.code,
  e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) },
  ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] },
  ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] },
  snaps: t.snaps
}));

// ---------- 3. TRUE DAILY MARK-TO-MARKET + STRICT `t-1` CAUSAL UTILIZATION ----------
function armorTrueMtm(arr, dayList, {
  tuned = true, maxOpen = 20, pctEq = 0.05, hardGap = 0, softSlip = 0, entrySlipBps = 0, dropSyms = null
}) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map();
  const closedAll = [], bySym = new Map();
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) {
      const t = open[i]; eq += t.pnl; bySym.set(t.sym, (bySym.get(t.sym) || 0) + t.pnl);
      if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d);
      if (d >= 15) brk = true; else if (d <= 7.5) brk = false;
      cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1);
    }
  };
  for (const t of arr) {
    fl(t.ts);
    if (dropSyms && dropSyms.has(t.sym)) continue;
    if (!tuned && t.code === 'STRONG_SHORT') continue; // pure original FS+CAP only!
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
    const slDist = Math.max(2, t.e.slDistPct);
    let mult = 1.0;
    if (tuned) {
      mult = slDist < 15 ? 0.35 : (slDist >= 25 ? 1.45 : 1.0);
      if (t.code === 'CAPITULATION_FLIP') {
        if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40;
        const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR_MS).length;
        mult *= rc <= 1 ? 1.0 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35));
      }
      mult = clamp(mult, 0.25, 1.80);
    }
    const rawM = eq * pctEq * mult * (brk ? 0.5 : 1);
    const used = open.reduce((sm, o) => sm + o.m, 0);
    const m = Math.min(eq - used, rawM); if (m < Math.max(8, rawM * 0.5)) continue;
    const fee = 0.12 + entrySlipBps / 100;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 + entrySlipBps / 100 : fee) - (re === 'S' ? hardGap : 0);
    let hit = false, mfe = 0; const dailyUnr = new Map();
    for (const sn of t.snaps) {
      if (sn[17] >= t.ex48.bts) break;
      const dk = new Date(sn[17]).toISOString().slice(0, 10);
      dailyUnr.set(dk, Math.max(-m, m * ((sn[1] + sn[14] - fee * 0.5) / 100)));
      if (!tuned || sn[0] < 60 || sn[0] % 60 !== 0) continue;
      if (sn[2] > mfe) mfe = sn[2];
      if (mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
      const sh = t.code !== 'STRONG_SHORT' && (sn[13] / slDist < 0.35);
      const mh = t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55;
      if (sh || mh) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; }
    }
    if (tuned && !hit && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') {
      netR = t.ex72.pxR + t.ex72.fAcc - fee - (t.ex72.re === 'S' ? hardGap : 0); exTs = t.ex72.bts;
    }
    const pnl = Math.max(-m, m * (netR / 100));
    const tr = { sym: t.sym, code: t.code, ts: t.ts, exTs, m, pnl, dailyUnr };
    act.add(t.sym); open.push(tr); closedAll.push(tr);
  }
  fl(1e15);

  // Build TRUE end-of-day MTM equity curve + open-at-00:00Z utilization!
  const dayEndEq = new Map(), openAt00 = new Map(), realizedCum = new Map();
  let cumR = 1000; const sortedEx = [...closedAll].sort((a, b) => a.exTs - b.exTs); let ei = 0;
  for (const dk of dayList) {
    const t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1;
    // Strict causal utilization at 00:00Z (positions ALREADY open BEFORE today's rebalance!)
    let u00 = 0; for (const t of closedAll) if (t.ts < t00 && t.exTs > t00) u00 += t.m;
    openAt00.set(dk, u00);
    while (ei < sortedEx.length && sortedEx[ei].exTs <= t24) { cumR += sortedEx[ei].pnl; ei++; }
    let unr = 0; for (const t of closedAll) if (t.ts <= t24 && t.exTs > t24) unr += (t.dailyUnr.get(dk) ?? 0);
    dayEndEq.set(dk, Math.max(10, cumR + unr));
    realizedCum.set(dk, cumR);
  }
  const rMtm = [], u00Frac = [];
  let prevEq = 1000;
  for (const dk of dayList) {
    const ec = dayEndEq.get(dk);
    rMtm.push(prevEq > 0 ? (ec - prevEq) / prevEq : 0);
    u00Frac.push(Math.min(1, openAt00.get(dk) / Math.max(1, prevEq)));
    prevEq = ec;
  }
  return { rMtm, u00Frac, bySym, endEq: prevEq };
}

function causalOvl(rV, rA, uLag, uMax, swFee = 0.0007) {
  // ZERO look-ahead: weights decided at 00:00Z from ALREADY-OPEN `ARMOR` positions `uLag[i]`!
  let prevW = 1; const out = [];
  for (let i = 0; i < rV.length; i++) {
    const uEff = Math.min(uMax, uLag[i]);
    const wV = 1 - uEff;
    const scaleA = uLag[i] > uMax && uLag[i] > 0 ? uMax / uLag[i] : 1;
    out.push(wV * rV[i] + scaleA * rA[i] - Math.abs(wV - prevW) * swFee);
    prevW = wV;
  }
  return out;
}
function pr(lbl, rs, dList, showDsr = true) {
  let e = 10000, pk = 10000, dd = 0;
  for (const r of rs) { e = Math.max(1, e * (1 + clamp(r, -0.95, 5))); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100;
  const { sr, dsr } = computeDSR(rs, 200);
  const dStr = showDsr ? ` | DSR200 ${dsr.toFixed(1)}%` : '';
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | CAGR ${cagr.toFixed(0).padStart(3)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)}${dStr}`);
}

const d21 = [...v5MapAll.keys()].filter((d) => d <= '2024-12-31').sort();
const dH1 = [...v5MapAll.keys()].filter((d) => d >= '2025-01-01').sort();
const d18 = [...v5Map18.keys()].sort();
const d55 = [...d21, ...dH1, ...d18];
const rV5_21 = d21.map((k) => v5MapAll.get(k)), rV5_H1 = dH1.map((k) => v5MapAll.get(k)), rV5_18 = d18.map((k) => v5Map18.get(k));
const rV5_55 = [...rV5_21, ...rV5_H1, ...rV5_18];

// Check each era cleanly with TRUE DAILY MTM + STRICT t-1 CAUSAL LAG!
console.log('=== B1–B4: TRUE DAILY MTM + STRICT CAUSAL `00:00Z` LAG (`V5` vs `ZERO-TUNE BASE` vs `ARMOR_20S_TR50`) ===');
for (const [nm, rV, dL, trs] of [
  ['2021-2024 (4.0Y incl. Luna/FTX)', rV5_21, d21, t21],
  ['★ BLIND H1 2025 (6M, NEVER TUNED!)', rV5_H1, dH1, tH1],
  ['18M 1m (113.94M real bars)', rV5_18, d18, t18]
]) {
  const base = armorTrueMtm(trs, dL, { tuned: false });
  const arm = armorTrueMtm(trs, dL, { tuned: true });
  const armQ = armorTrueMtm(trs, dL, { tuned: true, hardGap: 20, softSlip: 5, entrySlipBps: 50 });
  const top10 = new Set([...arm.bySym.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const armEx10 = armorTrueMtm(trs, dL, { tuned: true, dropSyms: top10 });
  console.log(`\n--- ${nm} | ρ_MTM(V5, ARMOR)=${corr(rV, arm.rMtm).toFixed(3)} | avg_u00=${(mean(arm.u00Frac) * 100).toFixed(1)}% ---`);
  pr('100% V5 solo', rV, dL);
  pr('PRE-RESERVED 70/30 V5 + PLAIN BASE', rV.map((v, i) => 0.7 * v + 0.3 * base.rMtm[i]), dL);
  pr('CAUSAL OVL30 PLAIN BASE (0 tune!)', causalOvl(rV, base.rMtm, base.u00Frac, 0.30, 0.0014), dL);
  pr('CAUSAL OVL30 ARMOR_TR50 (MTM G0)', causalOvl(rV, arm.rMtm, arm.u00Frac, 0.30, 0.0014), dL);
  pr('PRE-RES 70/30 V5 + ARMOR_TR50', rV.map((v, i) => 0.7 * v + 0.3 * arm.rMtm[i]), dL);
  pr('CAUSAL OVL30 EX-TOP-10-COINS!!', causalOvl(rV, armEx10.rMtm, armEx10.u00Frac, 0.30, 0.0014), dL);
  pr('QUAD: G20+5%sSlip+50bp+14sw+2xV5', causalOvl(rV.map((r) => r - 0.00025), armQ.rMtm, armQ.u00Frac, 0.30, 0.0014), dL);
}

// B5 & B6: FULL 6.0Y STITCHED (2021-01-01 → 2026-12-24, `2,185` DAYS!) — DSR(200), EX-TOP-10-DAYS, EX-OCT-2025, PAIRED BOOT!
const a21 = armorTrueMtm(t21, d21, { tuned: true }), aH1 = armorTrueMtm(tH1, dH1, { tuned: true }), a18 = armorTrueMtm(t18, d18, { tuned: true });
const b21 = armorTrueMtm(t21, d21, { tuned: false }), bH1 = armorTrueMtm(tH1, dH1, { tuned: false }), b18 = armorTrueMtm(t18, d18, { tuned: false });
const rArm6 = [...a21.rMtm, ...aH1.rMtm, ...a18.rMtm], uArm6 = [...a21.u00Frac, ...aH1.u00Frac, ...a18.u00Frac];
const rBase6 = [...b21.rMtm, ...bH1.rMtm, ...b18.rMtm], uBase6 = [...b21.u00Frac, ...bH1.u00Frac, ...b18.u00Frac];
const ovl6 = causalOvl(rV5_55, rArm6, uArm6, 0.30, 0.0014);
const ovlB6 = causalOvl(rV5_55, rBase6, uBase6, 0.30, 0.0014);
const ovlNoOct = ovl6.map((r, i) => d55[i].startsWith('2025-10') ? rV5_55[i] : r);
const dayDiff = ovl6.map((r, i) => [i, r - rV5_55[i]]).sort((a, b) => b[1] - a[1]);
const exTop3 = ovl6.map((r, i) => dayDiff.slice(0, 3).some((x) => x[0] === i) ? rV5_55[i] : r);
const exTop10 = ovl6.map((r, i) => dayDiff.slice(0, 10).some((x) => x[0] === i) ? rV5_55[i] : r);

console.log(`\n=== B5–B6: FULL 6.0Y (${d55.length} DAYS, TRUE DAILY MTM, STRICT t-1 00:00Z, 14bp SW, DSR M=200!) ===`);
pr('100% V5 solo (6.0Y)', rV5_55, d55);
pr('CAUSAL OVL30 PLAIN BASE (0 tune!)', ovlB6, d55);
pr('CAUSAL OVL30 ARMOR_TR50 (6.0Y)', ovl6, d55);
pr('  ↳ EX-OCT-2025 (drop Oct crash!)', ovlNoOct, d55);
pr('  ↳ EX-TOP-3-EXCESS-DAYS', exTop3, d55);
pr('  ↳ EX-TOP-10-EXCESS-DAYS!!', exTop10, d55);

// 5,000-path PAIRED block bootstrap (same random day blocks for V5 & OVL30!)
let s = 20261228; const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
let beatSr = 0, beatEq = 0, baseBeatEq = 0; const n = rV5_55.length, blk = 10;
for (let p = 0; p < 5000; p++) {
  let eV = 1, eO = 1, eB = 1, sV = 0, s2V = 0, sO = 0, s2O = 0, i = 0;
  while (i < n) {
    const st = Math.floor(rng() * n);
    for (let j = 0; j < blk && i < n; j++, i++) {
      const idx = (st + j) % n, rv = rV5_55[idx], ro = ovl6[idx], rb = ovlB6[idx];
      eV *= (1 + rv); eO *= (1 + ro); eB *= (1 + rb);
      sV += rv; s2V += rv * rv; sO += ro; s2O += ro * ro;
    }
  }
  const srV = sV / Math.sqrt(Math.max(1e-9, s2V - sV * sV / n)), srO = sO / Math.sqrt(Math.max(1e-9, s2O - sO * sO / n));
  if (srO > srV) beatSr++;
  if (eO > eV) beatEq++;
  if (eB > eV) baseBeatEq++;
}
console.log(`\n5,000-PATH PAIRED BOOTSTRAP (6.0Y): P(OVL30_ARMOR Eq > V5) = ${(beatEq / 50).toFixed(1)}% | P(SR > V5) = ${(beatSr / 50).toFixed(1)}% | P(ZERO-TUNE BASE Eq > V5) = ${(baseBeatEq / 50).toFixed(1)}%`);
