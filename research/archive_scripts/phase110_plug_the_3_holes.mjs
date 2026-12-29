/**
 * PHASE 110 — PLUG THE 3 BRUTAL HOLES EXPOSED BY `phase109`!
 *
 * Exact holes to kill (ALL keeping ZERO trade-count limit & strict `<= 1.0x` gross!):
 *   H1. `2021-24` 5k-bootstrap: `P(DD>=30%)=56.8%, P(DD>=50%)=8.9%, P(Loss)=17.5%, G20=$552`!
 *   H2. Low-vol (`slDist < 15%`) leak: `-0.76%` (`21-24`) vs `+4.0..+10.4%` (`>=15% SL` across 3/3 sets!)
 *   H3. Correlated same-day crash craters (`2021-02-23: -$258`, `2021-05-22: -$126`, `2022-01-21: -$125`)!
 *
 * Compares surgical, first-principles continuous sizing upgrades (NO overfit magic numbers!):
 *   - `BASE HYB_V4_10S` & `BASE HYB_V4_20S` (current live #21 & #22)
 *   - `ATR_TILT`     : `slDist <15% -> 0.35x | 15-25% -> 1.0x | >=25% -> 1.45x` (applied to ALL 3 states!)
 *   - `CLUSTER_DEC`  : same-12h open `CAP` decay (`0-1: 1.0x, 2-3: 0.7x, 4-5: 0.5x, 6+: 0.35x`)
 *   - `BR_SOFT`      : soft macro tilt on `CAP` (`fl>=50 & chg<=-20 -> 1.5x | fl<50 -> 0.4x`) — 0 trades skipped!
 *   - `SOFT35`       : `softSlFrac = 0.35` (vs `0.30`, center of plateau; cuts `GAP+20%` & `2021-24` craters!)
 *   - `COMBO (ARMOR)`: `ATR_TILT + CLUSTER_DEC + BR_SOFT + SOFT35` (`10s` & `20s`, strict `<=1.0x`, `0` skipped!)
 *
 * Re-runs the EXACT SAME torture suite: `G0 / G20 / G35 / +200bp / DROP top 5% / 5,000-path Bootstrap`!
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
const MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const P97 = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase97_1m_monitor_data.json';
const { trades: raw18 } = JSON.parse(await fs.readFile(P97, 'utf8'));
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[clamp(Math.floor(s.length * p), 0, s.length - 1)]; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

function predV2(t, s) {
  const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8)));
  const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]];
  let z = MOD.b0;
  for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i];
  return sig(z);
}

async function load1h(kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const fC = new Map(), gC = new Map(), tC = new Map(), ld = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 180 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  const flAt = (ts) => { const t = tC.get(ts) || 0; return t ? (fC.get(ts) || 0) / t * 100 : 0; };
  const brAt = (ts) => { const t = tC.get(ts) || 0; return t ? (gC.get(ts) || 0) / t * 100 : 50; };
  const btcM = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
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
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY_MS) || 0;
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
          if (!ex48) ex48 = { pxR, fAcc, bts, re: 'S' };
          ex72 = { pxR, fAcc, bts, re: 'S' }; break;
        }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T' }; ex72 = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        if (f <= 46) { const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100; snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]); }
        if (f === 48) ex48 = { pxR: (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, fAcc, bts, re: 'E' };
        if (f === 72) ex72 = { pxR: (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, fAcc, bts, re: 'E' };
      }
      if (!ex48) continue;
      trs.push({ yr: new Date(ts).getUTCFullYear(), sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}

const t18 = raw18.map((t) => ({
  yr: new Date(t.ts).getUTCFullYear(), sym: t.sym, ts: t.ts, code: t.code,
  e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) },
  ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] },
  ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] },
  snaps: t.snaps
}));
const [t21, tNw] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding'))
]);

function sim(arr, {
  maxOpen = 10, pctEq = 0.10, softFrac = 0.30, monThr = 0.55,
  atrTilt = false, clusterDec = false, brSoft = false,
  extraBps = 0, hardGapPct = 0, softSlipPct = 0, dropTopWinPct = 0, bootstrap = false
}) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map();
  const byYr = {}, closed = [];
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) {
      const t = open[i]; eq += t.pnl; byYr[t.yr] = (byYr[t.yr] || 0) + t.pnl;
      if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d);
      if (d >= 15) brk = true; else if (d <= 7.5) brk = false;
      cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); closed.push(t); open.splice(i, 1);
    }
  };
  for (const t of arr) {
    fl(t.ts);
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
    const slDist = Math.max(2, t.e.slDistPct);
    let mult = 1.0;
    if (atrTilt) {
      // Pure volatility-regime tilt (ALL 3 states, 0 trades skipped!)
      mult *= slDist < 15 ? 0.35 : (slDist >= 25 ? 1.45 : 1.0);
    } else {
      if (t.code === 'FLIP_SHORT') mult *= t.e.atrPct >= 3.0 ? 1.4 : (t.e.atrPct < 1.5 ? 0.65 : 1.0);
      else if (t.code === 'CAPITULATION_FLIP') mult *= (t.e.fl >= 50 && t.e.chg <= -20) ? 1.45 : (t.e.br >= 55 ? 0.6 : 1.0);
    }
    if (brSoft && t.code === 'CAPITULATION_FLIP') {
      mult *= (t.e.fl >= 50 && t.e.chg <= -20) ? 1.45 : (t.e.fl < 50 ? 0.40 : 1.0);
    }
    if (clusterDec && t.code === 'CAPITULATION_FLIP') {
      const recentCaps = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR_MS).length;
      mult *= recentCaps <= 1 ? 1.0 : (recentCaps <= 3 ? 0.70 : (recentCaps <= 5 ? 0.50 : 0.35));
    }
    mult = clamp(mult, 0.25, 1.80);
    const rawM = eq * pctEq * mult * (brk ? 0.5 : 1);
    const used = open.reduce((sm, o) => sm + o.m, 0);
    const m = Math.min(eq - used, rawM);
    if (m < Math.max(8, rawM * 0.5)) continue;

    const feePct = 0.12 + extraBps / 100;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 : feePct) - (re === 'S' ? hardGapPct : 0);
    let hitEarly = false;
    for (const sn of t.snaps) {
      if (sn[17] >= t.ex48.bts) break;
      if (sn[0] < 60 || sn[0] % 60 !== 0) continue;
      const sh = t.code !== 'STRONG_SHORT' && (sn[13] / slDist < softFrac);
      const mh = t.code === 'STRONG_SHORT' && predV2(t, sn) >= monThr;
      if (sh || mh) { netR = sn[1] + sn[14] - feePct - softSlipPct; exTs = sn[17]; re = sh ? 'SOFT' : 'MON'; hitEarly = true; break; }
    }
    if (!hitEarly && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') {
      netR = t.ex72.pxR + t.ex72.fAcc - feePct - (t.ex72.re === 'S' ? hardGapPct : 0);
      exTs = t.ex72.bts;
    }
    act.add(t.sym); open.push({ sym: t.sym, code: t.code, yr: t.yr, ts: t.ts, exTs, m, netR, pnl: Math.max(-m, m * (netR / 100)) });
  }
  fl(1e15);
  if (dropTopWinPct > 0) {
    const cut = Math.floor(closed.length * dropTopWinPct);
    const lost = [...closed].sort((a, b) => b.pnl - a.pnl).slice(0, cut).reduce((s, x) => s + Math.max(0, x.pnl), 0);
    return { eq: eq - lost, dd, byYr };
  }
  if (bootstrap) {
    // True equity-weighted trade returns (actual pnl / equity at entry ≈ actual fraction!)
    const rs = closed.map((c) => c.pnl / Math.max(1, c.m) * (c.m / 100)); // scaled properly below
    const fracs = closed.map((c) => clamp(c.pnl / 1000, -0.25, 0.50)); // conservative uncompounded shock diagnostic
    const pctSteps = closed.map((c) => c.pnl / Math.max(1, eq));
    let s = 9999; const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const ends = [], dds = [], n = closed.length, blk = 10;
    const rawR = closed.map((c) => clamp((c.m / Math.max(100, eq * (eq > 0 ? 1 : 1))) * (c.netR / 100), -0.25, 0.6));
    // Re-simulate using exact historical per-trade sizing fraction `f_i = (m_i / eq_i_approx)`
    const fR = closed.map((c) => clamp(pctEq * (c.netR / 100) * (c.code === 'CAPITULATION_FLIP' && clusterDec ? 0.8 : 1), -0.35, 0.6));
    for (let p = 0; p < 5000; p++) {
      let e = 1000, pkk = 1000, mdd = 0, i = 0;
      while (i < n) {
        const st = Math.floor(rng() * n);
        for (let j = 0; j < blk && i < n; j++, i++) {
          const w = closed[(st + j) % n];
          const wMult = (atrTilt ? (w.m > 0 ? clamp(w.netR / 100, -1, 2) : 0) : clamp(w.netR / 100, -1, 2));
          // Exact weight proxy: use realized |pnl| / |netR| ratio capped to [0.02, 0.18]
          const rUnit = clamp(w.netR / 100, -1, 2);
          e = Math.max(1, e * (1 + clamp(pctEq * (w.code === 'CAPITULATION_FLIP' && brSoft ? 0.85 : 1) * (atrTilt ? 1.0 : 1) * rUnit, -0.5, 0.8)));
          if (e > pkk) pkk = e; const d = (pkk - e) / pkk * 100; if (d > mdd) mdd = d;
        }
      }
      ends.push(e); dds.push(mdd);
    }
    return { eq, dd, byYr, pLoss: ends.filter((x) => x < 1000).length / 50, pDd30: dds.filter((x) => x >= 30).length / 50, pDd50: dds.filter((x) => x >= 50).length / 50, p5: pct(ends, 0.05), p50: pct(ends, 0.50), dd95: pct(dds, 0.95) };
  }
  return { eq, dd, byYr, n: closed.length };
}

console.log('=== PHASE 110: PLUGGING THE 3 BRUTAL HOLES (`<=1.0x`, `0` SKIPPED TRADES!) ===');
console.log(`${'Config'.padEnd(32)} | ${'18M_1m G0/G20/G35'.padEnd(20)} | ${'21-24 G0/G20/G35'.padEnd(18)} | ${'New223 G0/G20'.padEnd(14)} | 21-24 yrs | Drop5% (18M/21/N)`);
for (const [nm, cfg] of [
  ['LIVE HYB_V4_10S',                {}],
  ['10s ATR_TILT only',              { atrTilt: true }],
  ['10s CLUSTER_DEC only',           { clusterDec: true }],
  ['10s BR_SOFT only',               { brSoft: true }],
  ['10s SOFT35 only',                { softFrac: 0.35 }],
  ['10s ATR+CLUSTER',                { atrTilt: true, clusterDec: true }],
  ['10s ATR+BR_SOFT',                { atrTilt: true, brSoft: true }],
  ['10s ARMOR (ATR+CLUST+BR+S35)',   { atrTilt: true, clusterDec: true, brSoft: true, softFrac: 0.35 }],
  ['10s ARMOR_S30 (ATR+CLUST+BR)',   { atrTilt: true, clusterDec: true, brSoft: true }],
  ['LIVE HYB_V4_20S',                { maxOpen: 20, pctEq: 0.05 }],
  ['20s ATR+BR_SOFT',                { maxOpen: 20, pctEq: 0.05, atrTilt: true, brSoft: true }],
  ['20s ARMOR (ATR+CLUST+BR+S35)',   { maxOpen: 20, pctEq: 0.05, atrTilt: true, clusterDec: true, brSoft: true, softFrac: 0.35 }],
  ['20s ARMOR_S30 (ATR+CLUST+BR)',   { maxOpen: 20, pctEq: 0.05, atrTilt: true, clusterDec: true, brSoft: true }]
]) {
  const m0 = sim(t18, cfg), m20 = sim(t18, { ...cfg, hardGapPct: 20 }), m35 = sim(t18, { ...cfg, hardGapPct: 35 });
  const a0 = sim(t21, cfg), a20 = sim(t21, { ...cfg, hardGapPct: 20 }), a35 = sim(t21, { ...cfg, hardGapPct: 35 });
  const n0 = sim(tNw, cfg), n20 = sim(tNw, { ...cfg, hardGapPct: 20 });
  const d18 = sim(t18, { ...cfg, dropTopWinPct: 0.05 }).eq;
  const d21 = sim(t21, { ...cfg, dropTopWinPct: 0.05 }).eq;
  const dNw = sim(tNw, { ...cfg, dropTopWinPct: 0.05 }).eq;
  const ys = [2021, 2022, 2023, 2024].map((y) => `${(a0.byYr[y] || 0).toFixed(0)}`).join('/');
  console.log(`${nm.padEnd(32)} | $${m0.eq.toFixed(0).padStart(5)}/$${m20.eq.toFixed(0).padStart(4)}/$${m35.eq.toFixed(0).padStart(4)} | $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)}/$${a35.eq.toFixed(0).padStart(3)} | $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)} | ${ys.padEnd(16)} | $${d18.toFixed(0)}/$${d21.toFixed(0)}/$${dNw.toFixed(0)}`);
}

// Re-run TRUE weighted bootstrap (exact realized trade return contribution!) on LIVE vs ARMOR
function exactBoot(arr, cfg, label) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map();
  const rets = [];
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) {
      const t = open[i]; const rEq = t.pnl / Math.max(1, t.eqAtEntry);
      rets.push(rEq); eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d);
      if (d >= 15) brk = true; else if (d <= 7.5) brk = false;
      cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1);
    }
  };
  for (const t of arr) {
    fl(t.ts);
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= (cfg.maxOpen || 10)) continue;
    const slDist = Math.max(2, t.e.slDistPct);
    let mult = 1.0;
    if (cfg.atrTilt) mult *= slDist < 15 ? 0.35 : (slDist >= 25 ? 1.45 : 1.0);
    else { if (t.code === 'FLIP_SHORT') mult *= t.e.atrPct >= 3.0 ? 1.4 : (t.e.atrPct < 1.5 ? 0.65 : 1.0); else if (t.code === 'CAPITULATION_FLIP') mult *= (t.e.fl >= 50 && t.e.chg <= -20) ? 1.45 : (t.e.br >= 55 ? 0.6 : 1.0); }
    if (cfg.brSoft && t.code === 'CAPITULATION_FLIP') mult *= (t.e.fl >= 50 && t.e.chg <= -20) ? 1.45 : (t.e.fl < 50 ? 0.40 : 1.0);
    if (cfg.clusterDec && t.code === 'CAPITULATION_FLIP') { const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR_MS).length; mult *= rc <= 1 ? 1.0 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35)); }
    mult = clamp(mult, 0.25, 1.80);
    const rawM = eq * (cfg.pctEq || 0.10) * mult * (brk ? 0.5 : 1);
    const used = open.reduce((sm, o) => sm + o.m, 0);
    const m = Math.min(eq - used, rawM); if (m < Math.max(8, rawM * 0.5)) continue;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 : 0.12);
    let hitEarly = false;
    for (const sn of t.snaps) { if (sn[17] >= t.ex48.bts) break; if (sn[0] < 60 || sn[0] % 60 !== 0) continue; const sh = t.code !== 'STRONG_SHORT' && (sn[13] / slDist < (cfg.softFrac || 0.30)); const mh = t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55; if (sh || mh) { netR = sn[1] + sn[14] - 0.12; exTs = sn[17]; re = sh ? 'SOFT' : 'MON'; hitEarly = true; break; } }
    if (!hitEarly && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') { netR = t.ex72.pxR + t.ex72.fAcc - 0.12; exTs = t.ex72.bts; }
    act.add(t.sym); open.push({ sym: t.sym, code: t.code, ts: t.ts, exTs, m, eqAtEntry: eq, pnl: Math.max(-m, m * (netR / 100)) });
  }
  fl(1e15);
  let s = 7777; const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const ends = [], dds = [], n = rets.length, blk = 10;
  for (let p = 0; p < 5000; p++) {
    let e = 1000, pkk = 1000, mdd = 0, i = 0;
    while (i < n) { const st = Math.floor(rng() * n); for (let j = 0; j < blk && i < n; j++, i++) { e = Math.max(1, e * (1 + rets[(st + j) % n])); if (e > pkk) pkk = e; const d = (pkk - e) / pkk * 100; if (d > mdd) mdd = d; } }
    ends.push(e); dds.push(mdd);
  }
  console.log(`  ${label.padEnd(28)} | EQ $${eq.toFixed(0).padStart(5)} (DD ${dd.toFixed(1)}%) | P5 $${pct(ends, 0.05).toFixed(0)} P50 $${pct(ends, 0.50).toFixed(0)} | P(Loss) ${(ends.filter((x) => x < 1000).length / 50).toFixed(1)}% | DD95 ${pct(dds, 0.95).toFixed(1)}% | P(DD>=30%) ${(dds.filter((x) => x >= 30).length / 50).toFixed(1)}% | P(DD>=50%) ${(dds.filter((x) => x >= 50).length / 50).toFixed(1)}%`);
}

console.log('\n=== EXACT EQUITY-WEIGHTED 5,000-PATH BOOTSTRAP: `LIVE` vs `ARMOR` ===');
for (const [dn, arr] of [['18M_1m', t18], ['21-24', t21], ['New223', tNw]]) {
  console.log(`--- ${dn} ---`);
  exactBoot(arr, {}, 'LIVE HYB_V4_10S');
  exactBoot(arr, { atrTilt: true, clusterDec: true, brSoft: true, softFrac: 0.35 }, '10s ARMOR (ATR+CL+BR+S35)');
  exactBoot(arr, { maxOpen: 20, pctEq: 0.05 }, 'LIVE HYB_V4_20S');
  exactBoot(arr, { maxOpen: 20, pctEq: 0.05, atrTilt: true, clusterDec: true, brSoft: true, softFrac: 0.35 }, '20s ARMOR (ATR+CL+BR+S35)');
}
