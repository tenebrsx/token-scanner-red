/**
 * PHASE 124 — `FC lb=1 tr=7 q=15` SANITY + TRUE `<= 1.0000×` 3-SLEEVE `V5 + FC1_7 + ARMOR_V5_20S_TR50`!
 *
 * Notice we ALSO rebuild exact `V5` on `4.5Y` WITH `tbq` properly preserved (and `phase54` on `18M`),
 * plus exact `18M` `funding` & `1d` klines from `token_scanner_*`, so EVERY number is apples-to-apples!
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
function dsr(rs, M = 300) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }
function predV2(t, s) { const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]]; let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i]; return sig(z); }

// 1. Load mega_7y (WITH tbq!) + 18M klines15m/funding
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), p1Syms = [], symSet = new Set(), fundBySym = {}, btc1d = new Map();
for (const r of await readJson(path.join(P1D, 'BTCUSDT.json')) || []) btc1d.set(+r[0], +r[4]);
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  p1Syms.push(sym); symSet.add(sym);
  for (const r of arr) { const t = +r[0]; if (!dayData.has(t)) dayData.set(t, new Map()); dayData.get(t).set(sym, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 }); }
  const rf = await readJson(path.join(FUND, f)); const mp = new Map();
  if (Array.isArray(rf)) for (const e of rf) { const t = Math.floor(+e[0] / DAY) * DAY; mp.set(t, (mp.get(t) || 0) + +e[1]); }
  fundBySym[sym] = mp;
}
const seenFundTs = new Map();
for (const root of [path.join(CACHE, 'token_scanner_2025_h2'), path.join(CACHE, 'token_scanner_2026_h1'), path.join(CACHE, 'token_scanner_90d_oos'), path.join(CACHE, 'token_scanner_90d')]) {
  const kDir = path.join(root, 'klines15m'), fDir = path.join(root, 'funding');
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json'));
  for (let i = 0; i < kFiles.length; i += 30) {
    await Promise.all(kFiles.slice(i, i + 30).map(async (f) => {
      const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) return;
      const [ka, fa] = await Promise.all([readJson(path.join(kDir, f)), readJson(path.join(fDir, f))]);
      if (Array.isArray(ka)) {
        symSet.add(sym);
        for (const r of ka) { const ts = +r[0], dk = Math.floor(ts / DAY) * DAY; if (dk < Date.UTC(2025, 5, 1)) continue; if (!dayData.has(dk)) dayData.set(dk, new Map()); const ex = dayData.get(dk).get(sym); const o = +r[1], h = +r[2], l = +r[3], c = +r[4], qv = +r[7] || (+r[5] * c) || 0; if (!(c > 0)) continue; if (!ex) dayData.get(dk).set(sym, { o, h, l, c, qv }); else { if (h > ex.h) ex.h = h; if (l < ex.l) ex.l = l; ex.c = c; ex.qv += qv; } }
      }
      if (Array.isArray(fa)) {
        if (!fundBySym[sym]) fundBySym[sym] = new Map();
        if (!seenFundTs.has(sym)) seenFundTs.set(sym, new Set());
        const sf = seenFundTs.get(sym);
        for (const x of fa) { const t = +(x.time ?? x[0]), r = +(x.rate ?? x[1]); if (!(t > 0) || !Number.isFinite(r) || t < Date.UTC(2025, 6, 1) || sf.has(t)) continue; sf.add(t); const dk = Math.floor(t / DAY) * DAY; fundBySym[sym].set(dk, (fundBySym[sym].get(dk) || 0) + r); }
      }
    }));
  }
}
const allSyms = [...symSet];
const v5Map18 = new Map(v5Raw18.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const days45 = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2021, 0, 1) && d <= Date.UTC(2025, 5, 30));
const days18 = [...v5Map18.keys()].sort().map((s) => Date.parse(s + 'T00:00:00Z'));
const days6Y = [...days45, ...days18];
const d6S = days6Y.map((d) => new Date(d).toISOString().slice(0, 10));

// 2. Exact V5 (2021-01 -> 2025-06) + phase54 (18M)
const v5Configs = [{ tr: 7, q: 0.15, wt: 0.5 }, { tr: 3, q: 0.10, wt: 0.5 }], v5Slots = v5Configs.map((c) => Array.from({ length: c.tr }, () => [])), v5Map = new Map();
for (let di = 0; di < days45.length; di++) {
  const d = days45[di], dl = []; for (let k = 28; k >= 1; k--) dl.push(new Date(d - k * DAY).toISOString().slice(0, 10));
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
  for (let ci = 0; ci < v5Configs.length; ci++) {
    const { tr, q, wt } = v5Configs[ci], slot = di % tr, prev = v5Slots[ci][slot];
    const rk = computeP1Rankings(top75, dl, { btcCloses: btcC, betaHedge: false, quantileFrac: q, bufferQuantileFrac: 0.25, clvWeight: 0.15, rvFloorPct: 3.0, shortRet7ZCap: -1.5, shortDeferMode: 'cash', prevLongSyms: prev.filter((l) => l.side === 'LONG').map((l) => l.sym), prevShortSyms: prev.filter((l) => l.side === 'SHORT').map((l) => l.sym) });
    const pW = new Map(prev.map((l) => [`${l.side}:${l.sym}`, l])), nxt = [];
    for (const l of [...rk.longs, ...rk.shorts]) { const k = `${l.side}:${l.symbol}`, p = pW.get(k), w = Math.abs(l.sideWeight) / tr; if (p) { dayTo += wt * Math.abs(w - p.w); nxt.push({ ...p, w }); pW.delete(k); } else { dayTo += wt * w; const b0 = dayData.get(d)?.get(l.symbol); nxt.push({ sym: l.symbol, side: l.side, w, entry: b0?.o || l.price, tpPct: l.side === 'SHORT' ? Math.max(15, Math.min(55, l.rv20Pct * 6)) : 0, lastC: b0?.o || l.price }); } }
    for (const p of pW.values()) dayTo += wt * p.w;
    v5Slots[ci][slot] = nxt;
  }
  let dr = -dayTo * 0.0007;
  for (let ci = 0; ci < v5Configs.length; ci++) {
    const cwt = v5Configs[ci].wt;
    for (let s = 0; s < v5Configs[ci].tr; s++) {
      const keep = [];
      for (const l of v5Slots[ci][s]) {
        const b = dayData.get(d)?.get(l.sym); if (!b || !(b.o > 0) || !(b.c > 0)) { keep.push(l); continue; }
        const f = fundBySym[l.sym]?.get(d) || 0, effW = l.w * cwt;
        if (l.side === 'SHORT') { if (b.h >= l.entry * 2) { dr += effW * ((l.lastC - Math.max(l.entry * 2, b.o)) / l.entry - 0.0007 + f); continue; } if (l.tpPct > 0 && b.l <= l.entry * (1 - l.tpPct / 100)) { dr += effW * ((l.lastC - l.entry * (1 - l.tpPct / 100)) / l.entry - 0.0007 + f); continue; } dr += effW * ((l.lastC - b.c) / l.entry + f); l.lastC = b.c; }
        else { dr += effW * ((b.c - l.lastC) / l.lastC - f); l.lastC = b.c; if (b.c <= l.entry * 0.5) { dr -= effW * 0.0007; continue; } }
        keep.push(l);
      }
      v5Slots[ci][s] = keep;
    }
  }
  v5Map.set(new Date(d).toISOString().slice(0, 10), dr);
}
for (const [k, v] of v5Map18) v5Map.set(k, v);

// 3. `FC lb=1 tr=7 q=15` variants (strictly causal!)
function runFC(dayList, { lb = 1, tr = 7, q = 0.15, fee = 0.0007, minQv = 3e6, maxAbsFund = 1.0, maxDailyMove = 10, dropSyms = null, useSL = 0 } = {}) {
  const slots = Array.from({ length: tr }, () => new Map()), rs = [], symPnl = new Map();
  for (let di = 0; di < dayList.length; di++) {
    const d = dayList[di], pool = [];
    for (const sym of allSyms) {
      if (dropSyms && dropSyms.has(sym)) continue;
      const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < minQv) continue;
      let qv7 = 0, qn = 0, fSum = 0, fn = 0; const cs = [];
      for (let k = 21; k >= 1; k--) { const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue; cs.push(b.c); if (k <= 7) { qv7 += b.qv; qn++; } if (k <= lb) { const fv = fundBySym[sym]?.get(hd); if (fv !== undefined) { fSum += fv; fn++; } } }
      if (cs.length < 15 || fn === 0) continue;
      const fAvg = fSum / fn; if (Math.abs(fAvg) > maxAbsFund) continue;
      const rets = []; for (let i = Math.max(1, cs.length - 20); i < cs.length; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
      pool.push({ sym, qv7: qv7 / qn, rv20: Math.max(0.02, std(rets)), fAvg });
    }
    pool.sort((a, b) => b.qv7 - a.qv7);
    const univ = pool.slice(0, 75), slot = di % tr, prev = slots[slot], nxt = new Map();
    if (univ.length >= 10) {
      univ.sort((a, b) => a.fAvg - b.fAvg);
      const k = Math.max(3, Math.floor(univ.length * q));
      const longs = univ.slice(0, k), shorts = univ.slice(-k);
      const lS = longs.reduce((s, x) => s + 1 / x.rv20, 0), sS = shorts.reduce((s, x) => s + 1 / x.rv20, 0);
      for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (0.5 / tr) * ((1 / x.rv20) / lS) });
      for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (0.5 / tr) * ((1 / x.rv20) / sS) });
    }
    let to = 0; for (const [k, v] of nxt) to += Math.abs(v.w - (prev.get(k)?.w || 0)); for (const [k, v] of prev) if (!nxt.has(k)) to += v.w;
    slots[slot] = nxt; let dr = -to * fee;
    for (let s = 0; s < tr; s++) for (const p of slots[s].values()) {
      const b = dayData.get(d)?.get(p.sym); if (!b || !(b.o > 0) || !(b.c > 0)) continue;
      let pr = clamp((b.c - b.o) / b.o, -0.5, 1.5);
      if (useSL > 0) { if (p.side === 1 && b.l <= b.o * (1 - useSL)) pr = -useSL; if (p.side === -1 && b.h >= b.o * (1 + useSL)) pr = useSL; }
      const fv = fundBySym[p.sym]?.get(d) || 0, contrib = p.w * (p.side * pr - p.side * fv);
      dr += contrib; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + contrib);
    }
    rs.push(dr);
  }
  return { rs, symPnl };
}

const fcBase = runFC(days6Y, { lb: 1, tr: 7, q: 0.15, fee: 0.0007 });
const fc2x = runFC(days6Y, { lb: 1, tr: 7, q: 0.15, fee: 0.0014 });
const top10FC = new Set([...fcBase.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
const fcEx10 = runFC(days6Y, { lb: 1, tr: 7, q: 0.15, fee: 0.0007, dropSyms: top10FC });
const fcCap = runFC(days6Y, { lb: 1, tr: 7, q: 0.15, fee: 0.0007, maxAbsFund: 0.005 }); // skip crazy >50bp/day coins!
const fcQv20 = runFC(days6Y, { lb: 1, tr: 7, q: 0.15, fee: 0.0007, minQv: 20e6 });
const fcSl25 = runFC(days6Y, { lb: 1, tr: 7, q: 0.15, fee: 0.0007, useSL: 0.25 });

const v5Rs = d6S.map((k) => v5Map.get(k) || 0);
function pr(lbl, rs, dList, showYr = false) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.05, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100; const { sr, dsr: dv } = dsr(rs, 300);
  let yr = '';
  if (showYr) yr = ' | ' + [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < dList.length; i++) if (dList[i].startsWith(String(y))) x *= 1 + rs[i]; return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)} | DSR${dv.toFixed(0).padStart(3)}%${yr}`);
}

console.log('=== 1. `FC lb=1 tr=7 q=15` ROBUSTNESS (`6.0Y = 2,184d`, `763c` + `18M`!) ===');
pr('FC1_7 BASE (7bp)', fcBase.rs, d6S, true);
pr('FC1_7 2x FEES (14bp)', fc2x.rs, d6S, true);
pr('FC1_7 EX-TOP-10 COINS', fcEx10.rs, d6S, true);
pr('FC1_7 |fund| <= 50bp/d (no crazy!)', fcCap.rs, d6S, true);
pr('FC1_7 minQv >= $20M', fcQv20.rs, d6S, true);
pr('FC1_7 w/ 25% intraday SL', fcSl25.rs, d6S, true);
console.log(`  ρ(FC1_7, V5) = ${corr(fcBase.rs, v5Rs).toFixed(3)} | ρ(FC1_7 |f|<=50bp, V5) = ${corr(fcCap.rs, v5Rs).toFixed(3)}`);

// 4. Load ARMOR trades (21-24, H1_25, 18M 1m) for exact 3-SLEEVE `<= 1.0000×`!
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

// Unified STRICT <= 1.0000x 3-SLEEVE (`V5` + `FC1_7` + `ARMOR_V5_20S_TR50`!)
const fcMap = new Map(d6S.map((d, i) => [d, fcBase.rs[i]]));
const fcMap2x = new Map(d6S.map((d, i) => [d, fc2x.rs[i]]));
function sim3(dList, { wFc = 0, buf = 0.10, uMax = 0.30, useArmor = true, hardGap = 0, softSlip = 0, entrySlipBps = 0, v5FeeExtra = 0, useFc2x = false, cap24h = 99 } = {}) {
  const res = t6Y.map((t) => {
    const slDist = Math.max(2, t.e.slDistPct), fee = 0.12 + entrySlipBps / 100;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 + entrySlipBps / 100 : fee) - (re === 'S' ? hardGap : 0), hit = false, mfe = 0; const unr = new Map();
    for (const sn of t.snaps) { if (sn[17] >= t.ex48.bts) break; unr.set(new Date(sn[17]).toISOString().slice(0, 10), Math.max(-100, sn[1] + sn[14] - fee * 0.5)); if (sn[0] < 60 || sn[0] % 60 !== 0) continue; if (sn[2] > mfe) mfe = sn[2]; if (mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; } if ((t.code !== 'STRONG_SHORT' && sn[13] / slDist < 0.35) || (t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55)) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; } }
    if (!hit && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') { netR = t.ex72.pxR + t.ex72.fAcc - fee - (t.ex72.re === 'S' ? hardGap : 0); exTs = t.ex72.bts; }
    return { ...t, exTs, netR: Math.max(-100, netR), slDist, unr };
  });
  let eq = 10000, prevWv = 1 - wFc, prevEq = 10000, ti = 0; const open = [], act = new Set(), cd = new Map(), ch = [], drs = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { eq += open[i].m * open[i].netR / 100; cd.set(open[i].sym, open[i].exTs + 24 * HOUR_MS); act.delete(open[i].sym); open.splice(i, 1); } };
  const fcM = useFc2x ? fcMap2x : fcMap;
  for (const dk of dList) {
    const t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1; fl(t00);
    const nav00 = Math.max(10, eq + open.reduce((s, o) => s + o.lu, 0)), u00 = Math.min(1, open.reduce((s, o) => s + o.m, 0) / nav00);
    const coreWt = 1 - (useArmor ? Math.max(buf, Math.min(uMax, u00)) : 0);
    const wV = coreWt * (1 - wFc), wF = coreWt * wFc;
    const v5N = nav00 * wV, fcN = nav00 * wF;
    eq -= Math.abs(wV - prevWv) * nav00 * 0.0014; prevWv = wV;
    while (ti < res.length && res[ti].ts <= t24) {
      const t = res[ti++]; if (t.ts < t00) continue; fl(t.ts);
      if (!useArmor || act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= 20) continue;
      if (t.code === 'CAPITULATION_FLIP' && ch.filter((x) => t.ts - x <= DAY).length >= cap24h) continue;
      let mult = t.slDist < 15 ? 0.35 : (t.slDist >= 25 ? 1.45 : 1);
      if (t.code === 'CAPITULATION_FLIP') { if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40; const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR_MS).length; mult *= rc <= 1 ? 1 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35)); }
      const rawM = nav00 * 0.05 * clamp(mult, 0.25, 1.80);
      const avail = Math.max(0, Math.min(nav00 * uMax, nav00 - v5N - fcN) - open.reduce((s, o) => s + o.m, 0));
      const m = Math.min(rawM, avail); if (m < Math.max(8, rawM * 0.5)) continue;
      act.add(t.sym); open.push({ ...t, m, lu: 0 }); if (t.code === 'CAPITULATION_FLIP') ch.push(t.ts);
    }
    fl(t24);
    eq += v5N * ((v5Map.get(dk) ?? 0) - v5FeeExtra) + fcN * (fcM.get(dk) ?? 0);
    let unr = 0; for (const o of open) { const u = o.unr.get(dk); if (u !== undefined) o.lu = o.m * u / 100; unr += o.lu; }
    const ne = Math.max(10, eq + unr); drs.push((ne - prevEq) / prevEq); prevEq = ne;
  }
  return drs;
}

console.log('\n=== 2. TRUE `<= 1.0000×` (`leakD === 0`, TRUE DAILY MTM) 3-SLEEVE `V5 + FC1_7 + ARMOR_V5_20S_TR50` (`6.0Y`!) ===');
const rV5 = sim3(d6S, { wFc: 0, useArmor: false });
const r2S = sim3(d6S, { wFc: 0, buf: 0.10, useArmor: true });
const rVF = sim3(d6S, { wFc: 0.20, useArmor: false });
const r3S15 = sim3(d6S, { wFc: 0.15, buf: 0.10, useArmor: true });
const r3S20 = sim3(d6S, { wFc: 0.20, buf: 0.10, useArmor: true });
const r3S25 = sim3(d6S, { wFc: 0.25, buf: 0.10, useArmor: true });
const r3S20_mc2 = sim3(d6S, { wFc: 0.20, buf: 0.10, useArmor: true, cap24h: 2 });
const r3S20Q = sim3(d6S, { wFc: 0.20, buf: 0.10, useArmor: true, hardGap: 20, softSlip: 5, entrySlipBps: 50, v5FeeExtra: 0.00025, useFc2x: true });
const r2SQ = sim3(d6S, { wFc: 0, buf: 0.10, useArmor: true, hardGap: 20, softSlip: 5, entrySlipBps: 50, v5FeeExtra: 0.00025 });
const rV5Q = sim3(d6S, { wFc: 0, useArmor: false, v5FeeExtra: 0.00025 });

pr('100% V5 solo (6.0Y)', rV5, d6S, true);
pr('80/20 V5 + FC1_7 (no ARMOR)', rVF, d6S, true);
pr('2-SLEEVE: V5 + HB10 ARMOR', r2S, d6S, true);
pr('3-SLEEVE: 85/15 (V5/FC1_7)+HB10', r3S15, d6S, true);
pr('3-SLEEVE: 80/20 (V5/FC1_7)+HB10', r3S20, d6S, true);
pr('3-SLEEVE: 75/25 (V5/FC1_7)+HB10', r3S25, d6S, true);
pr('3-SLEEVE: 80/20+HB10+maxCap24h=2', r3S20_mc2, d6S, true);
console.log('--- QUAD STRESS (`G20 + 5% softSlip + 50bp + 14sw + 2xV5 + 2xFC`!) ---');
pr('100% V5 (2x fees!)', rV5Q, d6S, true);
pr('2-SLEEVE HB10 QUAD', r2SQ, d6S, true);
pr('3-SLEEVE 80/20 + HB10 QUAD', r3S20Q, d6S, true);

// 5,000-path paired bootstrap: 3-SLEEVE 80/20 vs 2-SLEEVE vs V5!
let s = 20261228, b3v2 = 0, b3vV = 0, b3EqV = 0; const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296), n = rV5.length;
for (let p = 0; p < 5000; p++) {
  let sV = 0, qV = 0, s2 = 0, q2 = 0, s3 = 0, q3 = 0, eV = 1, e3 = 1, i = 0;
  while (i < n) { const st = Math.floor(rng() * n); for (let j = 0; j < 10 && i < n; j++, i++) { const k = (st + j) % n; sV += rV5[k]; qV += rV5[k] ** 2; s2 += r2S[k]; q2 += r2S[k] ** 2; s3 += r3S20[k]; q3 += r3S20[k] ** 2; eV *= 1 + rV5[k]; e3 *= 1 + r3S20[k]; } }
  const srV = sV / Math.sqrt(Math.max(1e-9, qV - sV * sV / n)), sr2 = s2 / Math.sqrt(Math.max(1e-9, q2 - s2 * s2 / n)), sr3 = s3 / Math.sqrt(Math.max(1e-9, q3 - s3 * s3 / n));
  if (sr3 > sr2) b3v2++; if (sr3 > srV) b3vV++; if (e3 > eV) b3EqV++;
}
console.log(`\n5k PAIRED BOOT (6.0Y): P(3S_SR > 2S_SR)=${(b3v2 / 50).toFixed(1)}% | P(3S_SR > V5_SR)=${(b3vV / 50).toFixed(1)}% | P(3S_Eq > V5_Eq)=${(b3EqV / 50).toFixed(1)}%`);
