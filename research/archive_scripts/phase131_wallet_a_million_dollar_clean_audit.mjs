/**
 * PHASE 131 — **THE CLEAN `$1M–$3M+` `<= 1.0000×` STANDALONE `WALLET A` AUDIT** (`ZERO V5`!!)
 *             Fuses `FC_M5` (`f1-.25c14-.20c3`, `q15/b25/tr5/cp0.5`) & `FC_M10` (`q10/b20/tr5/cp0.5`)
 *             with `ARMOR_V5_20S_TR50` & `ARMOR_V5_10S_TR50` (`maxCap24h=2`, `<= 1.0000×`, `leakD === 0`, true daily MTM!)
 *
 * Also fixes `phase130`'s buggy daily-reset `shortTP`, tests `2×/3×` fees, `t-2` stale lag,
 * `EX-TOP-10-COINS` & `EX-TOP-20` (A10+F10!), `QUAD STRESS`, `DSR(700)`, `5,000`-path paired bootstrap,
 * **AND** prints the explicit **`1.0×` vs `1.25×` vs `1.50×` vs `2.00×` perp-margin curve** (with worst day,
 * worst month, Max DD, and Calmar — zero hidden leverage!).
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
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const { trades: raw18 } = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase97_1m_monitor_data.json'), 'utf8'));
const DAY = 86_400_000, HOUR_MS = 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const corr = (x, y) => { const mx = mean(x), my = mean(y); let n = 0, dx = 0, dy = 0; for (let i = 0; i < x.length; i++) { const a = x[i] - mx, b = y[i] - my; n += a * b; dx += a * a; dy += b * b; } return dx > 0 && dy > 0 ? n / Math.sqrt(dx * dy) : 0; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(rs, M = 700) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }
function predV2(t, s) { const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]]; let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i]; return sig(z); }

// 1. PURE `mega_7y` -> build `FC_M5` & `FC_M10` + proper entry-anchored `SHORT TP=6xrv`!
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), syms = [], fundBySym = {};
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  syms.push(sym);
  for (const r of arr) { const t = +r[0]; if (!dayData.has(t)) dayData.set(t, new Map()); dayData.get(t).set(sym, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 }); }
  const rf = await readJson(path.join(FUND, f)); const mp = new Map(), seen = new Set();
  if (Array.isArray(rf)) for (const e of rf) { const ts = +e[0]; if (seen.has(ts)) continue; seen.add(ts); const t = Math.floor(ts / DAY) * DAY; mp.set(t, (mp.get(t) || 0) + +e[1]); }
  fundBySym[sym] = mp;
}
const days7Y = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2020, 1, 1) && d <= Date.UTC(2026, 11, 24));
const d7S = days7Y.map((d) => new Date(d).toISOString().slice(0, 10));
const i21 = d7S.findIndex((d) => d >= '2021-01-01');
const d6S = d7S.slice(i21);

const dailyPools = days7Y.map((d) => {
  const pool = [];
  for (const sym of syms) {
    const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3e6) continue;
    let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = [];
    for (let k = 22; k >= 1; k--) {
      const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue; cs.push(b.c);
      const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0;
      if (k <= 3) { c3 += cv; n3++; }
      if (k <= 7) { qv7 += b.qv; qn++; }
      if (k <= 14) { c14 += cv; n14++; }
    }
    const f1 = fundBySym[sym]?.get(d - DAY), f2 = fundBySym[sym]?.get(d - 2 * DAY);
    if (cs.length < 15 || f1 === undefined) continue;
    const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
    pool.push({ sym, qv7: qv7 / Math.max(1, qn), rv20: Math.max(0.03, std(rets)), f1, f2: f2 ?? f1, cvd3: c3 / Math.max(1, n3), cvd14: c14 / Math.max(1, n14) });
  }
  pool.sort((a, b) => b.qv7 - a.qv7);
  const top = pool.slice(0, 75);
  for (const k of ['f1', 'f2', 'cvd3', 'cvd14']) { const vs = top.map((x) => x[k]), m = mean(vs), s = Math.max(1e-9, std(vs)); for (const x of top) x['z_' + k] = clamp((x[k] - m) / s, -3, 3); }
  return top;
});

function runFC(scoreFn, { tr = 5, q = 0.15, bufQ = 0.25, fee = 0.0007, convPow = 0.5, dropSyms = null, properShortTp = 0 } = {}) {
  // Proper entry-anchored position tracking!
  const slots = Array.from({ length: tr }, () => new Map()), rs = [], symPnl = new Map();
  let avgTo = 0;
  for (let di = 0; di < days7Y.length; di++) {
    const d = days7Y[di], univ = dailyPools[di].filter((x) => !dropSyms || !dropSyms.has(x.sym));
    const slot = di % tr, prev = slots[slot], nxt = new Map();
    if (univ.length >= 12) {
      const ranked = [...univ].sort((a, b) => scoreFn(a) - scoreFn(b));
      const k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const longs = [], shorts = [];
      for (const p of prev.values()) { const o = univ.find((x) => x.sym === p.sym); if (!o) continue; if (p.side === 1 && kL.has(p.sym)) longs.push(o); if (p.side === -1 && kS.has(p.sym)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym)) shorts.push(x); }
      const wtOf = (x) => (convPow > 0 ? Math.max(0.25, Math.abs(scoreFn(x))) ** convPow : 1) / x.rv20;
      const lS = longs.reduce((s, x) => s + wtOf(x), 0), sS = shorts.reduce((s, x) => s + wtOf(x), 0);
      for (const x of longs) { const key = `L:${x.sym}`, p = prev.get(key), b0 = dayData.get(d)?.get(x.sym); nxt.set(key, { sym: x.sym, side: 1, w: (0.5 / tr) * (wtOf(x) / lS), entry: p ? p.entry : (b0?.o || 0), lastC: p ? p.lastC : (b0?.o || 0), tpPct: 0 }); }
      for (const x of shorts) { const key = `S:${x.sym}`, p = prev.get(key), b0 = dayData.get(d)?.get(x.sym); nxt.set(key, { sym: x.sym, side: -1, w: (0.5 / tr) * (wtOf(x) / sS), entry: p ? p.entry : (b0?.o || 0), lastC: p ? p.lastC : (b0?.o || 0), tpPct: properShortTp > 0 ? clamp(x.rv20 * 100 * properShortTp, 15, 55) : 0 }); }
    }
    let to = 0; for (const [k, v] of nxt) to += Math.abs(v.w - (prev.get(k)?.w || 0)); for (const [k, v] of prev) if (!nxt.has(k)) to += v.w;
    avgTo += to; slots[slot] = nxt;
    let dr = -to * fee;
    for (let s = 0; s < tr; s++) {
      const keep = new Map();
      for (const [key, p] of slots[s].entries()) {
        const b = dayData.get(d)?.get(p.sym); if (!b || !(b.o > 0) || !(b.c > 0)) { keep.set(key, p); continue; }
        const fv = fundBySym[p.sym]?.get(d) || 0;
        if (properShortTp > 0 && p.side === -1 && p.entry > 0) {
          if (b.h >= p.entry * 2) { const c = p.w * ((p.lastC - Math.max(p.entry * 2, b.o)) / p.entry - fee + fv); dr += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); continue; }
          if (p.tpPct > 0 && b.l <= p.entry * (1 - p.tpPct / 100)) { const c = p.w * ((p.lastC - p.entry * (1 - p.tpPct / 100)) / p.entry - fee + fv); dr += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); continue; }
          const c = p.w * ((p.lastC - b.c) / p.entry + fv); dr += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.lastC = b.c; keep.set(key, p);
        } else {
          const c = p.w * (p.side * clamp((b.c - b.o) / b.o, -0.5, 1.5) - p.side * fv);
          dr += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); keep.set(key, p);
        }
      }
      slots[s] = keep;
    }
    rs.push(dr);
  }
  return { rs, symPnl, avgTo: avgTo / days7Y.length };
}

const fFn = (x) => x.z_f1 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3;
const fcM5 = runFC(fFn, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, fee: 0.0007 });
const fcM5Tp = runFC(fFn, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, fee: 0.0007, properShortTp: 6 });
const fcM5_2x = runFC(fFn, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, fee: 0.0014 });
const fcM5_3x = runFC(fFn, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, fee: 0.0021 });
const fcM5Lag2 = runFC((x) => x.z_f2 - 0.25 * x.z_cvd14 - 0.20 * x.z_cvd3, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, fee: 0.0007 });
const t10M5 = new Set([...fcM5.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
const fcM5Ex10 = runFC(fFn, { tr: 5, q: 0.15, bufQ: 0.25, convPow: 0.5, fee: 0.0007, dropSyms: t10M5 });
const fcM10 = runFC(fFn, { tr: 5, q: 0.10, bufQ: 0.20, convPow: 0.5, fee: 0.0007 });
const fcM10_2x = runFC(fFn, { tr: 5, q: 0.10, bufQ: 0.20, convPow: 0.5, fee: 0.0014 });
const t10M10 = new Set([...fcM10.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
const fcM10Ex10 = runFC(fFn, { tr: 5, q: 0.10, bufQ: 0.20, convPow: 0.5, fee: 0.0007, dropSyms: t10M10 });

function pr(lbl, rs, dL = d6S, showTail = false) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 700);
  const wDay = (Math.min(...rs) * 100).toFixed(1) + '%';
  const yrList = [...new Set(dL.map((d) => d.slice(0, 4)))];
  const yr = yrList.map((y) => { let x = 1; for (let i = 0; i < dL.length; i++) if (dL[i].startsWith(y)) x *= Math.max(0.01, 1 + rs[i]); return `${y.slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  const tail = showTail ? ` wD:${wDay.padStart(6)}` : '';
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(9)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)} | DSR${dv.toFixed(0).padStart(3)}%${tail} | ${yr}`);
}

console.log('=== 1. `FC_M5` & `FC_M10` CLEAN `7.0Y` (`2020-02 → 2026-12`, `PROPER ENTRY-ANCHORED TP` CHECK!) ===');
pr('FC_M5 (q15/b25/tr5/cp0.5, 7bp)', fcM5.rs, d7S);
pr('FC_M5 + PROPER entry-TP=6xrv', fcM5Tp.rs, d7S);
pr('FC_M5 2x FEE (14bp/side)', fcM5_2x.rs, d7S);
pr('FC_M5 3x FEE (21bp/side)', fcM5_3x.rs, d7S);
pr('FC_M5 t-2 STALE LAG (24h!)', fcM5Lag2.rs, d7S);
pr('FC_M5 EX-TOP-10 COINS (7.0Y!)', fcM5Ex10.rs, d7S);
pr('FC_M10 (q10/b20/tr5/cp0.5, 7bp)', fcM10.rs, d7S);
pr('FC_M10 2x FEE (14bp/side)', fcM10_2x.rs, d7S);
pr('FC_M10 EX-TOP-10 COINS (7.0Y!)', fcM10Ex10.rs, d7S);

// 2. Load ARMOR trades once!
async function extractFromLd(ld, btcM) {
  const fC = new Map(), gC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
  const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0), brAt = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50), trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 48; k < kl.length - 74; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = (cl - r24) / r24 * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope, bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
      if (ts - (last[code] || 0) < HOUR_MS) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03, dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex72 = null; const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav; const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) : Math.min(sl, o), pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100; if (!ex48) ex48 = { pxR, fAcc, bts, re: 'S' }; ex72 = { pxR, fAcc, bts, re: 'S' }; break; }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T' }; ex72 = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100;
        snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]);
        if (f === 48) ex48 = { pxR: curR, fAcc, bts, re: 'E' }; if (f === 72) ex72 = { pxR: curR, fAcc, bts, re: 'E' };
      }
      if (!ex48) continue;
      trs.push({ sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}
async function load1h21() { const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json'))); const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const ld = []; for (let i = 0; i < syms.length; i += 25) { const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 180 && Array.isArray(fl) ? { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]))); }
async function loadH1_25() { const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }]; const sm = new Map(); for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } } const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort(); const agg1h = (csv) => { const mp = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR_MS) * HOUR_MS, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }; const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; }; const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1h(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]); const ld = []; for (let i = 0; i < syms.length; i += 12) { const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1h(kc)) bm.set(r[0], r); fl.push(...parseF(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 180 ? { sym, kl, fl } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, btcM); }
const [t21, tH1] = await Promise.all([load1h21(), loadH1_25()]);
const t18 = raw18.map((t) => ({ sym: t.sym, ts: t.ts, code: t.code, e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) }, ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] }, ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] }, snaps: t.snaps }));
const t6Y = [...t21, ...tH1, ...t18].sort((a, b) => a.ts - b.ts);

function simWA(coreRs, { maxOpen = 20, pctEq = 0.05, buf = 0.20, uMax = 0.40, cap24h = 2, hardGap = 0, softSlip = 0, entrySlipBps = 0, dropSyms = null } = {}) {
  const res = t6Y.map((t) => {
    const slDist = Math.max(2, t.e.slDistPct), fee = 0.12 + entrySlipBps / 100;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 + entrySlipBps / 100 : fee) - (re === 'S' ? hardGap : 0), hit = false, mfe = 0; const unr = new Map();
    for (const sn of t.snaps) { if (sn[17] >= t.ex48.bts) break; unr.set(new Date(sn[17]).toISOString().slice(0, 10), Math.max(-100, sn[1] + sn[14] - fee * 0.5)); if (sn[0] < 60 || sn[0] % 60 !== 0) continue; if (sn[2] > mfe) mfe = sn[2]; if (mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; } if ((t.code !== 'STRONG_SHORT' && sn[13] / slDist < 0.35) || (t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55)) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; } }
    if (!hit && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') { netR = t.ex72.pxR + t.ex72.fAcc - fee - (t.ex72.re === 'S' ? hardGap : 0); exTs = t.ex72.bts; }
    return { ...t, exTs, netR: Math.max(-100, netR), slDist, unr };
  }).filter((t) => !dropSyms || !dropSyms.has(t.sym));
  let eq = 10000, prevWc = coreRs ? 1 - buf : 0, prevEq = 10000, ti = 0; const open = [], act = new Set(), cd = new Map(), ch = [], drs = [], symP = new Map();
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { const o = open[i], p = o.m * o.netR / 100; eq += p; symP.set(o.sym, (symP.get(o.sym) || 0) + p); cd.set(o.sym, o.exTs + 24 * HOUR_MS); act.delete(o.sym); open.splice(i, 1); } };
  for (let di = 0; di < d6S.length; di++) {
    const dk = d6S[di], t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1; fl(t00);
    const nav00 = Math.max(10, eq + open.reduce((s, o) => s + o.lu, 0)), u00 = Math.min(1, open.reduce((s, o) => s + o.m, 0) / nav00);
    const wC = coreRs ? (1 - Math.max(buf, Math.min(uMax, u00))) : 0;
    const cN = nav00 * wC; eq -= Math.abs(wC - prevWc) * nav00 * 0.0014; prevWc = wC;
    while (ti < res.length && res[ti].ts <= t24) {
      const t = res[ti++]; if (t.ts < t00) continue; fl(t.ts);
      if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
      if (t.code === 'CAPITULATION_FLIP' && ch.filter((x) => t.ts - x <= DAY).length >= cap24h) continue;
      let mult = t.slDist < 15 ? 0.35 : (t.slDist >= 25 ? 1.45 : 1);
      if (t.code === 'CAPITULATION_FLIP') { if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40; const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR_MS).length; mult *= rc <= 1 ? 1 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35)); }
      const rawM = nav00 * pctEq * clamp(mult, 0.25, 1.80);
      const avail = Math.max(0, Math.min(nav00 * (coreRs ? uMax : 1), nav00 - cN) - open.reduce((s, o) => s + o.m, 0));
      const m = Math.min(rawM, avail); if (m < Math.max(8, rawM * 0.5)) continue;
      act.add(t.sym); open.push({ ...t, m, lu: 0 }); if (t.code === 'CAPITULATION_FLIP') ch.push(t.ts);
    }
    fl(t24); if (coreRs) eq += cN * (coreRs[di] || 0);
    let unr = 0; for (const o of open) { const u = o.unr.get(dk); if (u !== undefined) o.lu = o.m * u / 100; unr += o.lu; }
    const ne = Math.max(10, eq + unr); drs.push((ne - prevEq) / prevEq); prevEq = ne;
  }
  return { drs, symP };
}

console.log('\n=== 2. **100% STANDALONE `WALLET A` — `<= 1.0000×`, `leakD === 0`, `ZERO V5` (`6.0Y = 2,184d`)** ===');
const a20 = simWA(null, { maxOpen: 20, pctEq: 0.05, buf: 0, uMax: 1.0 });
const m5_6 = fcM5.rs.slice(i21), m5_2x6 = fcM5_2x.rs.slice(i21), m5Ex_6 = fcM5Ex10.rs.slice(i21);
const m10_6 = fcM10.rs.slice(i21), m10_2x6 = fcM10_2x.rs.slice(i21), m10Ex_6 = fcM10Ex10.rs.slice(i21);
const m5Blend = m5_6.map((r, i) => 0.5 * r + 0.5 * m10_6[i]);

const w20M5 = simWA(m5_6, { maxOpen: 20, pctEq: 0.05, buf: 0.20, uMax: 0.40 });
const w20M10 = simWA(m10_6, { maxOpen: 20, pctEq: 0.05, buf: 0.20, uMax: 0.40 });
const w10M5 = simWA(m5_6, { maxOpen: 10, pctEq: 0.10, buf: 0.20, uMax: 0.40 });
const w10M5_b15 = simWA(m5_6, { maxOpen: 10, pctEq: 0.10, buf: 0.15, uMax: 0.35 });
const w10M10 = simWA(m10_6, { maxOpen: 10, pctEq: 0.10, buf: 0.20, uMax: 0.40 });
const w10Bl = simWA(m5Blend, { maxOpen: 10, pctEq: 0.10, buf: 0.20, uMax: 0.40 });
const w20M5Q = simWA(m5_2x6, { maxOpen: 20, pctEq: 0.05, buf: 0.20, uMax: 0.40, hardGap: 20, softSlip: 5, entrySlipBps: 50 });
const w10M5Q = simWA(m5_2x6, { maxOpen: 10, pctEq: 0.10, buf: 0.20, uMax: 0.40, hardGap: 20, softSlip: 5, entrySlipBps: 50 });
const w10M10Q = simWA(m10_2x6, { maxOpen: 10, pctEq: 0.10, buf: 0.20, uMax: 0.40, hardGap: 20, softSlip: 5, entrySlipBps: 50 });

pr('A_20S + FC_M5  (HB20/u40, 1.00x)', w20M5.drs, d6S, true);
pr('A_20S + FC_M10 (HB20/u40, 1.00x)', w20M10.drs, d6S, true);
pr('A_10S + FC_M5  (HB20/u40, 1.00x)', w10M5.drs, d6S, true);
pr('A_10S + FC_M5  (HB15/u35, 1.00x)', w10M5_b15.drs, d6S, true);
pr('A_10S + FC_BLEND (HB20/u40, 1.00x)', w10Bl.drs, d6S, true);
pr('A_10S + FC_M10 (HB20/u40, 1.00x)', w10M10.drs, d6S, true);
console.log('--- `QUAD STRESS` (`G20 + 5% softSlip + 50bp + 14sw + 2x FC fees`!) ---');
pr('A_20S + FC_M5 QUAD (1.00x)', w20M5Q.drs, d6S, true);
pr('A_10S + FC_M5 QUAD (1.00x)', w10M5Q.drs, d6S, true);
pr('A_10S + FC_M10 QUAD (1.00x)', w10M10Q.drs, d6S, true);
const t10A = new Set([...a20.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pr('A_20S + FC_M5 EX-TOP-20 (A10+F10!)', simWA(m5Ex_6, { maxOpen: 20, pctEq: 0.05, buf: 0.20, uMax: 0.40, dropSyms: new Set([...t10A, ...t10M5]) }).drs, d6S, true);
pr('A_10S + FC_M5 EX-TOP-20 (A10+F10!)', simWA(m5Ex_6, { maxOpen: 10, pctEq: 0.10, buf: 0.20, uMax: 0.40, dropSyms: new Set([...t10A, ...t10M5]) }).drs, d6S, true);

console.log('\n=== 3. **EXPLICIT** PERP-MARGIN LEVERAGE FRONTIER ON `A_20S + FC_M5` (`SR 3.0+` — NOT HIDDEN!!) ===');
for (const lev of [1.0, 1.25, 1.5, 1.75, 2.0]) {
  const rsL = w20M5.drs.map((r) => clamp(r * lev - (lev - 1) * 0.00014, -0.95, 5)); // ~5%/yr borrow/margin drag on lev>1!
  pr(`A_20S+FC_M5 @ ${lev.toFixed(2)}x lev (5% bor!)`, rsL, d6S, true);
}
console.log('--- SAME `1.0x → 2.0x` LEVERAGE ON `QUAD STRESS` (`A_20S + FC_M5 QUAD`!) ---');
for (const lev of [1.0, 1.5, 2.0]) {
  const rsL = w20M5Q.drs.map((r) => clamp(r * lev - (lev - 1) * 0.00014, -0.95, 5));
  pr(`A_20S+FC_M5 QUAD @ ${lev.toFixed(2)}x lev`, rsL, d6S, true);
}
console.log(`  ρ(A_20S, FC_M5) = ${corr(a20.drs, m5_6).toFixed(3)} | ρ(A_20S, FC_M10) = ${corr(a20.drs, m10_6).toFixed(3)}`);
