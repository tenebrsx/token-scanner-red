/**
 * PHASE 116 — KILL THE REMAINING ILLUSIONS:
 *   1. Measure the EXACT intraday `wV + u_intraday` leverage leak inside `phase115`'s `causalOvl`!
 *   2. Enforce **TRUE `<= 1.0000×` HARD-CASH-GATED** execution (ZERO intraday borrowing, EVER!):
 *      - Mode A: `STRICT_HARD_RES` — `V5` holds `wV = 0.70`, `ARMOR` holds `0.30` cash sleeve (at `1×` of sleeve OR `max 30%` total portfolio margin, so `wV + u <= 1.0000×` EVERY MINUTE!).
 *      - Mode B: `STRICT_00Z_QUEUE` — `V5` holds `wV = 1 - uMax`, OR dynamic `wV[d] = 1 - min(uMax, uTarget[d-1])`, and **new `ARMOR` signals intraday can ONLY use remaining cash `1 - wV[d] - uNow` (excess SKIPPED or deferred to next `00:00Z` rebalance!)** — `max(wV + u_now) === 1.0000×`!
 *      - Mode C: `FIXED_BUFFER_10` / `FIXED_BUFFER_20` — reserve `10%` or `20%` permanent cash buffer for `ARMOR` (`wV = 0.90` or `0.80` max, dynamically lowered further to `0.70` at `00:00Z` if `u00 > buf`) + HARD cap `uNow <= 1 - wV[d]`!
 *      - Mode D: `DEFER_TO_00Z` — any intraday signal waits until `00:00Z` next day when `V5` trims to `1 - min(uMax, uOpen + uPending)` (TRUE realistic daily-rebalanced `V5` + `00:00Z` `ARMOR` entry, ZERO intraday leverage!).
 *   3. Check `YEAR-BY-YEAR` (`2021`, `2022`, `2023`, `2024`, `H1_25`, `H2_25`, `2026`) returns, DD, SR!
 *   4. Print TOP 10 coins in `18M_1m` & `2021-24` + check if they are delisted/dead/microcap or real Binance perps!
 *   5. Check `H1_25` `ARMOR` vs `V5` daily drawdown & why `ρ_MTM = 0.404`!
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

// 1. V5 daily returns (2021-01-01 -> 2025-06-30)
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

// 2. Load trades for 2021-24, H1 2025, 18M 1m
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

// Precompute per-trade outcome (independent of portfolio sizing gate)
function resolveTrade(t, { tuned = true, hardGap = 0, softSlip = 0, entrySlipBps = 0 } = {}) {
  const slDist = Math.max(2, t.e.slDistPct);
  const fee = 0.12 + entrySlipBps / 100;
  let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 + entrySlipBps / 100 : fee) - (re === 'S' ? hardGap : 0);
  let hit = false, mfe = 0; const dailyUnrR = new Map();
  for (const sn of t.snaps) {
    if (sn[17] >= t.ex48.bts) break;
    const dk = new Date(sn[17]).toISOString().slice(0, 10);
    dailyUnrR.set(dk, Math.max(-100, sn[1] + sn[14] - fee * 0.5));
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
  return { sym: t.sym, code: t.code, ts: t.ts, exTs, netR: Math.max(-100, netR), slDist, e: t.e, dailyUnrR };
}

/**
 * UNIFIED TRUE-PORTFOLIO `<= 1.0000×` DAILY-MARK-TO-MARKET SIMULATOR
 *
 * Tracks a SINGLE `$10,000` portfolio (`V5` + `ARMOR` sharing the EXACT same cash balance)!
 * Every single minute, `wV_today + sum(openArmorMargin) / equity <= 1.0000` (except `leak` mode,
 * which reproduces `phase115` to measure its EXACT max intraday exposure leak!).
 */
function simJoint(trades, dList, v5Map, {
  mode = 'HARD_BUF', // 'LEAK_P115' | 'HARD_BUF' | 'FIXED_RES' | 'NO_ARMOR'
  buf = 0.20,        // permanent cash reserve for ARMOR (in HARD_BUF) or sleeve (in FIXED_RES)
  uMax = 0.30,       // max total portfolio margin allowed for ARMOR
  pctEq = 0.05,      // base trade size as fraction of total portfolio equity
  tuned = true,
  maxOpen = 20,
  swFee = 0.0014,
  v5FeeExtra = 0,    // extra daily fee drag on V5 (e.g., 0.00025 = 2x V5 fees)
  hardGap = 0, softSlip = 0, entrySlipBps = 0,
  dropSyms = null
}) {
  const res = trades.map((t) => resolveTrade(t, { tuned, hardGap, softSlip, entrySlipBps }))
    .filter((t) => (!dropSyms || !dropSyms.has(t.sym)) && (tuned || t.code !== 'STRONG_SHORT'));

  let eq = 10000, pk = 10000, maxDd = 0, prevWv = 1.0, maxIntradayExp = 0, leakDays = 0, skippedCash = 0, taken = 0;
  let ti = 0; const open = [], act = new Set(), cd = new Map(), symPnl = new Map();
  const dailyR = [], wVHist = [], uPeakHist = [], avgUHist = [];
  let prevDayEq = 10000;

  const flushUntil = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exTs <= ts) {
        const o = open[i];
        const pnl = o.m * (o.netR / 100);
        eq += pnl;
        symPnl.set(o.sym, (symPnl.get(o.sym) || 0) + pnl);
        cd.set(o.sym, o.exTs + 24 * HOUR_MS);
        act.delete(o.sym);
        open.splice(i, 1);
      }
    }
  };

  for (const dk of dList) {
    const t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1;
    // 1. Realize any ARMOR trades that closed prior to 00:00Z
    flushUntil(t00);
    // 2. Compute current open ARMOR notional at 00:00Z (strictly causal!)
    const u00Dollar = open.reduce((s, o) => s + o.m, 0);
    const unr00 = open.reduce((s, o) => s + o.lastUnr, 0);
    const nav00 = Math.max(10, eq + unr00);
    const u00Frac = Math.min(1, u00Dollar / nav00);

    // 3. Choose today's `V5` weight `wV` at 00:00Z!
    let wV = 1.0;
    if (mode === 'NO_ARMOR') wV = 1.0;
    else if (mode === 'FIXED_RES') wV = 1.0 - buf;
    else if (mode === 'HARD_BUF') wV = 1.0 - Math.max(buf, Math.min(uMax, u00Frac));
    else if (mode === 'LEAK_P115') wV = 1.0 - Math.min(uMax, u00Frac);
    else if (mode === 'PURE_CASH_0') wV = 1.0 - Math.min(uMax, u00Frac); // 0% buffer, strictly refuse intraday overflow!

    const v5Notional = nav00 * wV;
    const swCost = Math.abs(wV - prevWv) * nav00 * swFee;
    eq -= swCost;
    prevWv = wV;
    wVHist.push(wV);

    // 4. Process ALL intraday ARMOR entries & exits strictly within `[t00, t24]`
    let dayMaxExp = wV + u00Frac;
    let dayHadLeak = false;
    while (ti < res.length && res[ti].ts <= t24) {
      const t = res[ti++];
      if (t.ts < t00) continue;
      flushUntil(t.ts);
      if (mode === 'NO_ARMOR') continue;
      if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;

      const slDist = t.slDist;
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
      const rawM = nav00 * pctEq * mult;
      const usedNow = open.reduce((s, o) => s + o.m, 0);
      const maxArmorDollar = mode === 'LEAK_P115'
        ? nav00 * uMax
        : Math.min(nav00 * uMax, Math.max(0, nav00 - v5Notional)); // STRICT <= 1.0000x HARD CASH CAP!
      const avail = Math.max(0, maxArmorDollar - usedNow);
      const m = Math.min(rawM, avail);
      if (m < Math.max(8, rawM * 0.5)) { skippedCash++; continue; }

      taken++;
      act.add(t.sym);
      open.push({ ...t, m, lastUnr: 0 });
      const expNow = (v5Notional + usedNow + m) / nav00;
      if (expNow > dayMaxExp) dayMaxExp = expNow;
      if (expNow > 1.0001) dayHadLeak = true;
    }

    // 5. Realize intraday exits through t24, apply today's V5 return, mark open ARMOR positions to 23:00Z!
    flushUntil(t24);
    const rV = (v5Map.get(dk) ?? 0) - v5FeeExtra;
    eq += v5Notional * rV;

    let unrEnd = 0;
    for (const o of open) {
      const ur = o.dailyUnrR.get(dk);
      if (ur !== undefined) o.lastUnr = o.m * (ur / 100);
      unrEnd += o.lastUnr;
    }
    const navEnd = Math.max(10, eq + unrEnd);
    dailyR.push((navEnd - prevDayEq) / prevDayEq);
    prevDayEq = navEnd;
    if (navEnd > pk) pk = navEnd;
    maxDd = Math.max(maxDd, (pk - navEnd) / pk * 100);
    if (dayMaxExp > maxIntradayExp) maxIntradayExp = dayMaxExp;
    if (dayHadLeak) leakDays++;
    uPeakHist.push(dayMaxExp);
    avgUHist.push(open.reduce((s, o) => s + o.m, 0) / navEnd);
  }
  const cagr = ((prevDayEq / 10000) ** (365 / dList.length) - 1) * 100;
  const sr = std(dailyR) > 0 ? (mean(dailyR) / std(dailyR)) * Math.sqrt(365) : 0;
  return { endEq: prevDayEq, cagr, maxDd, sr, cal: maxDd > 0 ? cagr / maxDd : 0, maxIntradayExp, leakDays, taken, skippedCash, avgWv: mean(wVHist), dailyR, symPnl };
}

function fmt(lbl, x) {
  console.log(`  ${lbl.padEnd(37)} | $${x.endEq.toFixed(0).padStart(7)} | CAGR ${x.cagr.toFixed(0).padStart(3)}% | DD ${x.maxDd.toFixed(1).padStart(4)}% | SR ${x.sr.toFixed(2)} | Cal ${x.cal.toFixed(2).padStart(5)} | maxExp ${x.maxIntradayExp.toFixed(2)}x | leakD ${String(x.leakDays).padStart(3)} | t=${x.taken}/sk=${x.skippedCash}`);
}

const d21 = [...v5MapAll.keys()].filter((d) => d <= '2024-12-31').sort();
const dH1 = [...v5MapAll.keys()].filter((d) => d >= '2025-01-01').sort();
const d18 = [...v5Map18.keys()].sort();
const d6Y = [...d21, ...dH1, ...d18];
const v5Map6Y = new Map([...v5MapAll, ...v5Map18]);
const t6Y = [...t21, ...tH1, ...t18].sort((a, b) => a.ts - b.ts);

console.log('=== PHASE 116A: EXPOSING THE INTRADAY `>1.00×` LEAK IN `phase115` vs TRUE `<= 1.0000×` JOINT PORTFOLIO! ===');
for (const [nm, trs, dL, vm] of [
  ['2021-2024 (4.0Y)', t21, d21, v5MapAll],
  ['★ BLIND H1 2025 (6M)', tH1, dH1, v5MapAll],
  ['18M 1m (113.94M bars)', t18, d18, v5Map18],
  ['FULL 6.0Y (2,184 days)', t6Y, d6Y, v5Map6Y]
]) {
  console.log(`\n--- ${nm} ---`);
  fmt('100% V5 solo', simJoint(trs, dL, vm, { mode: 'NO_ARMOR' }));
  fmt('LEAK_P115 (max30, no intraday cap!)', simJoint(trs, dL, vm, { mode: 'LEAK_P115', uMax: 0.30 }));
  fmt('STRICT PURE_0 (0% buf, cap<=1.00x!)', simJoint(trs, dL, vm, { mode: 'PURE_CASH_0', uMax: 0.30 }));
  fmt('STRICT HARD_BUF 10% (cap<=1.00x!)', simJoint(trs, dL, vm, { mode: 'HARD_BUF', buf: 0.10, uMax: 0.30 }));
  fmt('STRICT HARD_BUF 15% (cap<=1.00x!)', simJoint(trs, dL, vm, { mode: 'HARD_BUF', buf: 0.15, uMax: 0.30 }));
  fmt('STRICT HARD_BUF 20% (cap<=1.00x!)', simJoint(trs, dL, vm, { mode: 'HARD_BUF', buf: 0.20, uMax: 0.30 }));
  fmt('STRICT FIXED_RES 30% (70/30, 1.00x)', simJoint(trs, dL, vm, { mode: 'FIXED_RES', buf: 0.30, uMax: 0.30 }));
  fmt('STRICT HARD_BUF 15% PLAIN (0 tune)', simJoint(trs, dL, vm, { mode: 'HARD_BUF', buf: 0.15, uMax: 0.30, tuned: false }));
  fmt('HARD_BUF 15% QUAD STRESS', simJoint(trs, dL, vm, { mode: 'HARD_BUF', buf: 0.15, uMax: 0.30, hardGap: 20, softSlip: 5, entrySlipBps: 50, v5FeeExtra: 0.00025 }));
}

// Year-by-year breakdown of STRICT HARD_BUF 15% vs 100% V5!
const v5Full = simJoint(t6Y, d6Y, v5Map6Y, { mode: 'NO_ARMOR' });
const hb15 = simJoint(t6Y, d6Y, v5Map6Y, { mode: 'HARD_BUF', buf: 0.15, uMax: 0.30 });
const hb15P = simJoint(t6Y, d6Y, v5Map6Y, { mode: 'HARD_BUF', buf: 0.15, uMax: 0.30, tuned: false });
const fr30 = simJoint(t6Y, d6Y, v5Map6Y, { mode: 'FIXED_RES', buf: 0.30, uMax: 0.30 });
console.log('\n=== PHASE 116B: YEAR-BY-YEAR RETURN / DD (`100% V5` vs `HARD_BUF 15%` vs `PLAIN` vs `FIXED 70/30`) ===');
for (const yr of ['2021', '2022', '2023', '2024', '2025', '2026']) {
  const idxs = d6Y.map((d, i) => d.startsWith(yr) ? i : -1).filter((i) => i >= 0);
  const st = (rs) => { let e = 1, p = 1, dd = 0; for (const i of idxs) { e *= 1 + rs[i]; p = Math.max(p, e); dd = Math.max(dd, (p - e) / p * 100); } const s = idxs.map((i) => rs[i]); const sr = std(s) > 0 ? mean(s) / std(s) * Math.sqrt(365) : 0; return `${((e - 1) * 100).toFixed(1).padStart(6)}% (DD${dd.toFixed(1).padStart(4)}%, SR${sr.toFixed(2)})`; };
  console.log(`  ${yr}: V5 ${st(v5Full.dailyR)} | HB15 ${st(hb15.dailyR)} | PLAIN15 ${st(hb15P.dailyR)} | 70/30 ${st(fr30.dailyR)}`);
}

// Top 10 coins concentration inside 18M_1m and 2021-24!
const a18 = simJoint(t18, d18, v5Map18, { mode: 'HARD_BUF', buf: 0.15, uMax: 0.30 });
const a21 = simJoint(t21, d21, v5MapAll, { mode: 'HARD_BUF', buf: 0.15, uMax: 0.30 });
console.log('\n=== PHASE 116C: TOP-10 ARMOR COINS (`18M 1m` vs `2021-24`) ===');
const top18 = [...a18.symPnl.entries()].sort((a, b) => b[1] - a[1]);
const sum18 = top18.reduce((s, x) => s + x[1], 0);
console.log(`  18M 1m (${top18.length} coins traded, total ARMOR PnL=$${sum18.toFixed(0)}):`, top18.slice(0, 10).map(([k, v]) => `${k}:$${v.toFixed(0)}(${(v / sum18 * 100).toFixed(1)}%)`).join(', '));
const top21 = [...a21.symPnl.entries()].sort((a, b) => b[1] - a[1]);
const sum21 = top21.reduce((s, x) => s + x[1], 0);
console.log(`  21-24  (${top21.length} coins traded, total ARMOR PnL=$${sum21.toFixed(0)}):`, top21.slice(0, 10).map(([k, v]) => `${k}:$${v.toFixed(0)}(${(v / sum21 * 100).toFixed(1)}%)`).join(', '));
console.log(`  18M 1m EX-TOP-10-COINS (HARD_BUF 15%):`);
const ex10 = new Set(top18.slice(0, 10).map((x) => x[0]));
fmt('18M 1m EX-TOP-10-COINS (HB15)', simJoint(t18, d18, v5Map18, { mode: 'HARD_BUF', buf: 0.15, uMax: 0.30, dropSyms: ex10 }));
const ex10_21 = new Set(top21.slice(0, 10).map((x) => x[0]));
fmt('21-24  EX-TOP-10-COINS (HB15)', simJoint(t21, d21, v5MapAll, { mode: 'HARD_BUF', buf: 0.15, uMax: 0.30, dropSyms: ex10_21 }));
