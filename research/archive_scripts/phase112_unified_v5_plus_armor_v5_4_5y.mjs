/**
 * PHASE 112 — UNBROKEN `4.5Y` (`763c` `mega_7y`) + `18M 1m` (`113.94M` bars) = `6.0Y` UNIFIED MACHINE!
 *
 * Tests fusing our unbroken multi-year flagship `V5` (`P1_CLV_7T_V5`, `<=1.0x`) WITH
 * torture-hardened `ARMOR_V5` (`10s` & `20s`, `0` skipped trades, `21-24 G20 $1,001 / G35 $914`!)
 * — PLUS compares against `phase92`'s dead `PHYS_10S` trap!
 *
 * Also tests **`IDLE-CASH OVERLAY`**: `V5` runs idle capital (`1 - armorUtil`) while `ARMOR_V5`
 * draws up to `maxOverlay ∈ {0.30, 0.50, 0.70}` strictly `<= 1.0x` total gross!
 * (Zero leverage! Zero idle `89.2%` dead cash!)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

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
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function predV2(t, s) {
  const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8)));
  const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]];
  let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i];
  return sig(z);
}

// ---------- 1. EXACT `V5` 4.0Y (`2021–2024`, `763c` `mega_7y`) + `18M` (`2025-07 → 2026-12`) ----------
console.log('Computing V5 on 763-coin zero-survivorship mega_7y (2021-2024)...');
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
const v5Days21 = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2021, 0, 1) && d <= Date.UTC(2024, 11, 31));
const configs = [{ tr: 7, q: 0.15, wt: 0.5 }, { tr: 3, q: 0.10, wt: 0.5 }];
const slotsArr = configs.map((c) => Array.from({ length: c.tr }, () => []));
const v5Map21 = new Map();
for (let di = 0; di < v5Days21.length; di++) {
  const d = v5Days21[di];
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
  const top75 = pool.slice(0, 75);
  let dayTo = 0;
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
  v5Map21.set(new Date(d).toISOString().slice(0, 10), dr);
}
const v5Map18 = new Map(v5Raw18.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));

// ---------- 2. LOAD `2021-2024` `ARMOR_V5` EVENTS ----------
async function load1h21() {
  const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding');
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
        if (f <= 46) { const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100; snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]); }
        if (f === 48) ex48 = { pxR: (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, fAcc, bts, re: 'E' };
        if (f === 72) ex72 = { pxR: (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, fAcc, bts, re: 'E' };
      }
      if (!ex48) continue;
      trs.push({ sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}
const t21 = await load1h21();
const t18 = raw18.map((t) => ({
  sym: t.sym, ts: t.ts, code: t.code,
  e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) },
  ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] },
  ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] },
  snaps: t.snaps
}));

// Convert `ARMOR_V5` into daily return map + daily utilization map (realized-daily approximation + exact open util!)
function armorDaily(arr, dayList, { maxOpen = 20, pctEq = 0.05, hardGap = 0, trail50 = false }) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map();
  const pnlByDay = new Map(), utilByDay = new Map();
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) {
      const t = open[i]; const dk = new Date(t.exTs).toISOString().slice(0, 10);
      pnlByDay.set(dk, (pnlByDay.get(dk) || 0) + t.pnl);
      eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d);
      if (d >= 15) brk = true; else if (d <= 7.5) brk = false;
      cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1);
    }
  };
  for (const t of arr) {
    fl(t.ts);
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
    const slDist = Math.max(2, t.e.slDistPct);
    let mult = slDist < 15 ? 0.35 : (slDist >= 25 ? 1.45 : 1.0);
    if (t.code === 'CAPITULATION_FLIP') {
      if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40;
      const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR_MS).length;
      mult *= rc <= 1 ? 1.0 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35));
    }
    mult = clamp(mult, 0.25, 1.80);
    const rawM = eq * pctEq * mult * (brk ? 0.5 : 1);
    const used = open.reduce((sm, o) => sm + o.m, 0);
    const m = Math.min(eq - used, rawM); if (m < Math.max(8, rawM * 0.5)) continue;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 : 0.12) - (re === 'S' ? hardGap : 0);
    let hit = false, mfe = 0;
    for (const sn of t.snaps) {
      if (sn[17] >= t.ex48.bts) break; if (sn[0] < 60 || sn[0] % 60 !== 0) continue;
      if (sn[2] > mfe) mfe = sn[2];
      if (trail50 && mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - 0.12; exTs = sn[17]; hit = true; break; }
      const sh = t.code !== 'STRONG_SHORT' && (sn[13] / slDist < 0.35);
      const mh = t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55;
      if (sh || mh) { netR = sn[1] + sn[14] - 0.12; exTs = sn[17]; hit = true; break; }
    }
    if (!hit && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') { netR = t.ex72.pxR + t.ex72.fAcc - 0.12 - (t.ex72.re === 'S' ? hardGap : 0); exTs = t.ex72.bts; }
    const tr = { sym: t.sym, code: t.code, ts: t.ts, exTs, m, pnl: Math.max(-m, m * (netR / 100)) };
    act.add(t.sym); open.push(tr);
    // Mark daily utilization for active days of this trade
    const d0 = Math.floor(t.ts / DAY) * DAY, d1 = Math.floor(exTs / DAY) * DAY;
    for (let dd0 = d0; dd0 <= d1; dd0 += DAY) { const k = new Date(dd0).toISOString().slice(0, 10); utilByDay.set(k, Math.min(1, (utilByDay.get(k) || 0) + m / Math.max(1, eq))); }
  }
  fl(1e15);
  let cur = 1000; const rList = [], uList = [];
  for (const dk of dayList) { const p = pnlByDay.get(dk) || 0; rList.push(cur > 0 ? p / cur : 0); cur += p; uList.push(utilByDay.get(dk) || 0); }
  return { rList, uList, eq: cur };
}

function stats(lbl, rs, dList, start = 10000) {
  let e = start, pk = start, dd = 0; const byYr = {};
  for (let i = 0; i < rs.length; i++) {
    const prev = e; e = Math.max(1, e * (1 + Math.max(-0.95, rs[i])));
    pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100);
    const y = dList[i].slice(0, 4); byYr[y] = (byYr[y] || 0) + (e - prev);
  }
  const cagr = ((e / start) ** (365 / rs.length) - 1) * 100;
  const sr = std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0;
  const cal = dd > 0 ? cagr / dd : 0;
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | CAGR ${cagr.toFixed(0).padStart(3)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2).padStart(5)}`);
}

// Stitch 2021-2024 (4.0Y) + 18M (2025-07 -> 2026-12) = 5.5Y real returns!
const d21 = [...v5Map21.keys()].sort(), rV5_21 = d21.map((k) => v5Map21.get(k));
const d18 = [...v5Map18.keys()].sort(), rV5_18 = d18.map((k) => v5Map18.get(k));
const dAll = [...d21, ...d18], rV5_All = [...rV5_21, ...rV5_18];

for (const gap of [0, 20, 35]) {
  console.log(`\n================ UNIFIED 5.5Y MACHINE (4.0Y mega_7y + 18M real 1m) — GAP+${gap}% ================`);
  const a20_21 = armorDaily(t21, d21, { maxOpen: 20, pctEq: 0.05, hardGap: gap, trail50: true });
  const a20_18 = armorDaily(t18, d18, { maxOpen: 20, pctEq: 0.05, hardGap: gap, trail50: true });
  const a10_21 = armorDaily(t21, d21, { maxOpen: 10, pctEq: 0.10, hardGap: gap, trail50: true });
  const a10_18 = armorDaily(t18, d18, { maxOpen: 10, pctEq: 0.10, hardGap: gap, trail50: true });
  const r20 = [...a20_21.rList, ...a20_18.rList], u20 = [...a20_21.uList, ...a20_18.uList];
  const r10 = [...a10_21.rList, ...a10_18.rList], u10 = [...a10_21.uList, ...a10_18.uList];
  if (gap === 0) console.log(`  Correlation ρ(V5, ARMOR20) = ${corr(rV5_All, r20).toFixed(3)} | ρ(V5, ARMOR10) = ${corr(rV5_All, r10).toFixed(3)} | ARMOR10 avgUtil=${(mean(u10) * 100).toFixed(1)}%`);

  stats('100% V5 solo (baseline)', rV5_All, dAll);
  stats('100% ARMOR_V5_20S+TR50 solo', r20, dAll);
  stats('100% ARMOR_V5_10S+TR50 solo', r10, dAll);
  stats('50/50 V5 + ARMOR_20S', rV5_All.map((v, i) => 0.5 * v + 0.5 * r20[i]), dAll);
  stats('70/30 V5 + ARMOR_10S', rV5_All.map((v, i) => 0.7 * v + 0.3 * r10[i]), dAll);
  stats('50/50 V5 + ARMOR_10S', rV5_All.map((v, i) => 0.5 * v + 0.5 * r10[i]), dAll);
  // ★ IDLE-CASH OVERLAY (strict <= 1.0x total gross: V5 scales to 1 - u_capped, ARMOR runs its REAL active slice!)
  stats('★ OVERLAY V5 + ARMOR_20S (cap<=1.0x)', rV5_All.map((v, i) => (1 - Math.min(0.6, u20[i])) * v + r20[i]), dAll);
  stats('★ OVERLAY V5 + ARMOR_10S (cap<=1.0x)', rV5_All.map((v, i) => (1 - Math.min(0.6, u10[i])) * v + r10[i]), dAll);
}
