/**
 * PHASE 117 — LIQUIDITY, `2022` AUTOPSY, `CAP/FS/SS_INV` ATTRIBUTION & CAPACITY TRUTH
 *
 * Tests the final 4 kill-shots on `V5 + HARD_BUF 10%/15% ARMOR_20S_TR50`:
 *   1. Inspect `18M 1m` top-10 coins: `qv24h`, trade count, code (`FS`/`CAP`/`SS_INV`), `avgR`, `win%`.
 *   2. Liquidity filter (`qv >= $5M / $15M / $30M / $50M / $100M`) + **REAL square-root market impact**
 *      (`slipPct = 2 * 50 * sqrt(orderUsd / qv24h)` bps) across `$10k`, `$100k`, and `$500k` account sizes!
 *   3. `2022` bear autopsy: WHY did `HB15` drop from `+27.9%` (`V5`) to `+13.6%` (`DD 20.3%`) in 2022?
 *      Which exact signal (`CAP`, `FS`, `SS_INV`) and which dates caused the crater?
 *   4. Apples-to-apples `QUAD STRESS`: compare `HB10/HB15 QUAD` against **`V5 2× FEE`** (not `V5 1×`!).
 *   5. `CAP` / `FS` / `SS_INV` standalone ablation inside `HARD_BUF 10%` across `2021-24`, `H1 2025`, `18M 1m`!
 *   6. `18M 1m` **NON-OVERLAPPING** check: `5%` per trade capped by `0.5%` of `qv24h` (`maxPosUsd = 0.005 * qv24h`)!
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

// 1. V5 daily returns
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

// 2. Load 2021-24 and H1 2025 with qv24h included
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
        if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) : Math.min(sl, o); const pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100; if (!ex48) ex48 = { pxR, fAcc, bts, re: 'S' }; ex72 = { pxR, fAcc, bts, re: 'S' }; break; }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T' }; ex72 = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100;
        snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]);
        if (f === 48) ex48 = { pxR: curR, fAcc, bts, re: 'E' };
        if (f === 72) ex72 = { pxR: curR, fAcc, bts, re: 'E' };
      }
      if (!ex48) continue;
      trs.push({ sym, ts, code, qv, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps });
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
const t21 = await load1h21();
const t18 = raw18.map((t) => ({
  sym: t.sym, ts: t.ts, code: t.code, qv: 10 ** (t.e.logQv || 7),
  e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) },
  ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] },
  ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] },
  snaps: t.snaps
}));

function resolveTrade(t, { tuned = true, hardGap = 0, softSlip = 0, entrySlipBps = 0 } = {}) {
  const slDist = Math.max(2, t.e.slDistPct), fee = 0.12 + entrySlipBps / 100;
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
  return { sym: t.sym, code: t.code, ts: t.ts, exTs, qv: t.qv, netR: Math.max(-100, netR), slDist, e: t.e, dailyUnrR };
}

function simJoint(trades, dList, v5Map, {
  startEq = 10000, mode = 'HARD_BUF', buf = 0.10, uMax = 0.30, pctEq = 0.05,
  minQv = 0, maxQvFrac = 1, impactCoef = 0, allowCodes = null,
  swFee = 0.0014, v5FeeExtra = 0, hardGap = 0, softSlip = 0, entrySlipBps = 0
} = {}) {
  const res = trades.map((t) => resolveTrade(t, { hardGap, softSlip, entrySlipBps }))
    .filter((t) => t.qv >= minQv && (!allowCodes || allowCodes.has(t.code)));
  let eq = startEq, pk = startEq, maxDd = 0, prevWv = 1.0, taken = 0, ti = 0, prevDayEq = startEq;
  const open = [], act = new Set(), cd = new Map(), dailyR = [], closed = [];
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) {
      const o = open[i]; const imp = impactCoef > 0 ? Math.min(15, 2 * impactCoef * Math.sqrt(o.m / Math.max(1e6, o.qv)) * 100) : 0;
      const rAdj = Math.max(-100, o.netR - imp);
      const pnl = o.m * (rAdj / 100);
      eq += pnl; closed.push({ sym: o.sym, code: o.code, ts: o.ts, exTs: o.exTs, qv: o.qv, m: o.m, r: rAdj, pnl });
      cd.set(o.sym, o.exTs + 24 * HOUR_MS); act.delete(o.sym); open.splice(i, 1);
    }
  };
  for (const dk of dList) {
    const t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1;
    fl(t00);
    const u00Dollar = open.reduce((s, o) => s + o.m, 0), unr00 = open.reduce((s, o) => s + o.lastUnr, 0);
    const nav00 = Math.max(10, eq + unr00), u00Frac = Math.min(1, u00Dollar / nav00);
    const wV = mode === 'NO_ARMOR' ? 1.0 : (1.0 - Math.max(buf, Math.min(uMax, u00Frac)));
    const v5Not = nav00 * wV; eq -= Math.abs(wV - prevWv) * nav00 * swFee; prevWv = wV;
    while (ti < res.length && res[ti].ts <= t24) {
      const t = res[ti++]; if (t.ts < t00) continue; fl(t.ts);
      if (mode === 'NO_ARMOR' || act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= 20) continue;
      let mult = t.slDist < 15 ? 0.35 : (t.slDist >= 25 ? 1.45 : 1.0);
      if (t.code === 'CAPITULATION_FLIP') {
        if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40;
        const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR_MS).length;
        mult *= rc <= 1 ? 1.0 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35));
      }
      mult = clamp(mult, 0.25, 1.80);
      const rawM = nav00 * pctEq * mult;
      const capQv = maxQvFrac < 1 ? t.qv * maxQvFrac : Infinity;
      const usedNow = open.reduce((s, o) => s + o.m, 0);
      const avail = Math.max(0, Math.min(nav00 * uMax, nav00 - v5Not) - usedNow);
      const m = Math.min(rawM, avail, capQv);
      if (m < Math.max(8, Math.min(rawM, capQv) * 0.5)) continue;
      taken++; act.add(t.sym); open.push({ ...t, m, lastUnr: 0 });
    }
    fl(t24);
    eq += v5Not * ((v5Map.get(dk) ?? 0) - v5FeeExtra);
    let unrEnd = 0; for (const o of open) { const ur = o.dailyUnrR.get(dk); if (ur !== undefined) o.lastUnr = o.m * (ur / 100); unrEnd += o.lastUnr; }
    const navEnd = Math.max(10, eq + unrEnd);
    dailyR.push((navEnd - prevDayEq) / prevDayEq); prevDayEq = navEnd;
    if (navEnd > pk) pk = navEnd; maxDd = Math.max(maxDd, (pk - navEnd) / pk * 100);
  }
  const cagr = ((prevDayEq / startEq) ** (365 / dList.length) - 1) * 100;
  const sr = std(dailyR) > 0 ? mean(dailyR) / std(dailyR) * Math.sqrt(365) : 0;
  return { endEq: prevDayEq, cagr, maxDd, sr, cal: maxDd > 0 ? cagr / maxDd : 0, taken, closed, dailyR };
}
const fmt = (lbl, x) => console.log(`  ${lbl.padEnd(40)} | $${x.endEq.toFixed(0).padStart(7)} | CAGR ${x.cagr.toFixed(0).padStart(3)}% | DD ${x.maxDd.toFixed(1).padStart(4)}% | SR ${x.sr.toFixed(2)} | Cal ${x.cal.toFixed(2).padStart(5)} | n=${x.taken}`);

const d21 = [...v5MapAll.keys()].filter((d) => d <= '2024-12-31').sort();
const d18 = [...v5Map18.keys()].sort();

console.log('=== 1. TOP-10 `18M 1m` COINS: `qv24h`, SIGNAL CODE & TRADE COUNT ===');
const a18 = simJoint(t18, d18, v5Map18, { buf: 0.15 });
const bySym = new Map();
for (const c of a18.closed) {
  const x = bySym.get(c.sym) || { pnl: 0, n: 0, w: 0, qvs: [], codes: new Set(), rs: [] };
  x.pnl += c.pnl; x.n++; if (c.r > 0) x.w++; x.qvs.push(c.qv / 1e6); x.codes.add(c.code.slice(0, 3)); x.rs.push(c.r);
  bySym.set(c.sym, x);
}
for (const [s, x] of [...bySym.entries()].sort((a, b) => b[1].pnl - a[1].pnl).slice(0, 12)) {
  console.log(`  ${s.padEnd(14)} | PnL $${x.pnl.toFixed(0).padStart(5)} | n=${x.n} (w=${x.w}) | avgR=${mean(x.rs).toFixed(1)}% | avgQv=$${mean(x.qvs).toFixed(1)}M | codes=${[...x.codes].join('/')}`);
}

console.log('\n=== 2. LIQUIDITY FLOOR & REAL √(SIZE/QV) MARKET IMPACT (`18M 1m`, `HB15`, `<=1.00x`) ===');
fmt('100% V5 solo (18M 1m)', simJoint(t18, d18, v5Map18, { mode: 'NO_ARMOR' }));
for (const mq of [5, 15, 30, 50, 100]) {
  fmt(`HB15 minQv >= $${mq}M`, simJoint(t18, d18, v5Map18, { buf: 0.15, minQv: mq * 1e6 }));
}
fmt('HB15 maxPos<=0.5% qv24h ($100k start!)', simJoint(t18, d18, v5Map18, { startEq: 100000, buf: 0.15, maxQvFrac: 0.005 }));
fmt('HB15 sqrt-impact c=0.5 ($10k start)', simJoint(t18, d18, v5Map18, { startEq: 10000, buf: 0.15, impactCoef: 0.5 }));
fmt('HB15 sqrt-impact c=0.5 ($100k start)', simJoint(t18, d18, v5Map18, { startEq: 100000, buf: 0.15, impactCoef: 0.5 }));
fmt('HB15 sqrt-impact c=0.5 ($500k start)', simJoint(t18, d18, v5Map18, { startEq: 500000, buf: 0.15, impactCoef: 0.5 }));
fmt('HB15 minQv>=$30M + impact($100k)', simJoint(t18, d18, v5Map18, { startEq: 100000, buf: 0.15, minQv: 30e6, impactCoef: 0.5 }));

console.log('\n=== 3. `2022` BEAR AUTOPSY (`ARMOR` TRADES CLOSED IN 2022!) ===');
const a21 = simJoint(t21, d21, v5MapAll, { buf: 0.15 });
const c22 = a21.closed.filter((c) => new Date(c.ts).getUTCFullYear() === 2022);
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  const sub = c22.filter((c) => c.code === code);
  console.log(`  2022 ${code.padEnd(18)}: n=${String(sub.length).padStart(3)} | avgR=${mean(sub.map((x) => x.r)).toFixed(2)}% | win=${(sub.filter((x) => x.r > 0).length / Math.max(1, sub.length) * 100).toFixed(1)}% | PnL=$${sub.reduce((s, x) => s + x.pnl, 0).toFixed(0)}`);
}
const worst22 = [...c22].sort((a, b) => a.pnl - b.pnl).slice(0, 6);
console.log('  Worst 6 trades 2022:', worst22.map((x) => `${new Date(x.ts).toISOString().slice(0, 10)} ${x.sym} ${x.code.slice(0, 3)} ${x.r.toFixed(1)}% ($${x.pnl.toFixed(0)})`).join(' | '));

console.log('\n=== 4. APPLES-TO-APPLES `QUAD STRESS` (`V5 2x` vs `HB10 QUAD` vs `HB15 QUAD`) ===');
for (const [nm, trs, dL, vm] of [['2021-2024', t21, d21, v5MapAll], ['18M 1m', t18, d18, v5Map18]]) {
  console.log(`--- ${nm} ---`);
  fmt('100% V5 (2x fees baseline!)', simJoint(trs, dL, vm, { mode: 'NO_ARMOR', v5FeeExtra: 0.00025 }));
  fmt('HB10 QUAD (G20+5%s+50bp+14sw+2xV5)', simJoint(trs, dL, vm, { buf: 0.10, hardGap: 20, softSlip: 5, entrySlipBps: 50, v5FeeExtra: 0.00025 }));
  fmt('HB15 QUAD (G20+5%s+50bp+14sw+2xV5)', simJoint(trs, dL, vm, { buf: 0.15, hardGap: 20, softSlip: 5, entrySlipBps: 50, v5FeeExtra: 0.00025 }));
}

console.log('\n=== 5. SIGNAL ABLATION INSIDE `HB10` (`2021-24` vs `18M 1m`) ===');
for (const [nm, trs, dL, vm] of [['2021-2024', t21, d21, v5MapAll], ['18M 1m', t18, d18, v5Map18]]) {
  console.log(`--- ${nm} ---`);
  fmt('100% V5 solo', simJoint(trs, dL, vm, { mode: 'NO_ARMOR' }));
  fmt('HB10 ALL (FS + CAP + SS_INV)', simJoint(trs, dL, vm, { buf: 0.10 }));
  fmt('HB10 FS only', simJoint(trs, dL, vm, { buf: 0.10, allowCodes: new Set(['FLIP_SHORT']) }));
  fmt('HB10 CAP only', simJoint(trs, dL, vm, { buf: 0.10, allowCodes: new Set(['CAPITULATION_FLIP']) }));
  fmt('HB10 SS_INV only', simJoint(trs, dL, vm, { buf: 0.10, allowCodes: new Set(['STRONG_SHORT']) }));
  fmt('HB10 FS + CAP (no SS_INV)', simJoint(trs, dL, vm, { buf: 0.10, allowCodes: new Set(['FLIP_SHORT', 'CAPITULATION_FLIP']) }));
}
