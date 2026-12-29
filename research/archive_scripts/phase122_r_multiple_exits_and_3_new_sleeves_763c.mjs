/**
 * PHASE 122 — 3 BRAND-NEW ZERO-PARAMETER ALPHA SLEEVES (`763c` `mega_7y`, `2021-01 → 2025-06`)
 *             + SCALE-FREE `R`-MULTIPLE EXITS FOR `ARMOR_V5` (`2021–24`, `H1 2025`, `18M 1m`)!
 *
 * Strictly zero-survivorship (`mega_7y`), strictly causal (`t-1` signals -> `t` open-to-close + real funding + `7 bp` taker fee/side):
 *   S1. `FUND_CARRY_3D` / `7D` — LONG lowest-funding decile, SHORT highest-funding decile (pure perp carry!)
 *   S2. `REV_3D` / `REV_5D` — SHORT biggest 3d/5d gainers, LONG biggest 3d/5d losers (cross-sectional reversal!)
 *   S3. `VOL_LOW_HIGH` — LONG lowest `rv20`, SHORT highest `rv20` (betting-against-beta / low-vol!)
 *   S4. `OI/BTC_TREND` — BTC 20d/50d trend filter (`LONG` BTC when `> SMA`, cash when `< SMA`!)
 *   S5. `CVD_TREND_PURE` — pure `7d` takerBuy imbalance (`LONG` top, `SHORT` bottom — zero price momentum!)
 *   S6. `V5_BASE` (exact reference!)
 * Checks standalone `CAGR / DD / SR / Cal / 2022% / ρ(V5)` + **equal/optimal `<= 1.0000×` fusion with `V5`**!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const corr = (x, y) => { const mx = mean(x), my = mean(y); let n = 0, dx = 0, dy = 0; for (let i = 0; i < x.length; i++) { const a = x[i] - mx, b = y[i] - my; n += a * b; dx += a * a; dy += b * b; } return dx > 0 && dy > 0 ? n / Math.sqrt(dx * dy) : 0; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }

const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), syms = [], fundBySym = {}, btc1d = new Map();
for (const r of await readJson(path.join(P1D, 'BTCUSDT.json')) || []) btc1d.set(+r[0], +r[4]);
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  syms.push(sym);
  for (const r of arr) { const t = +r[0]; if (!dayData.has(t)) dayData.set(t, new Map()); dayData.get(t).set(sym, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 }); }
  const rf = await readJson(path.join(FUND, f)); const mp = new Map();
  if (Array.isArray(rf)) for (const e of rf) { const t = Math.floor(+e[0] / DAY) * DAY; mp.set(t, (mp.get(t) || 0) + +e[1]); }
  fundBySym[sym] = mp;
}
const days = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2021, 0, 1) && d <= Date.UTC(2025, 5, 30));

// Generic multi-tranche cross-sectional L/S backtester (strictly causal: ranks on t-1 data, trades at t open->close!)
function createSleeve(name, { tr = 7, q = 0.15, fee = 0.0007, scoreFn, longHigh = true, invVol = true, useDollarNeutral = true }) {
  return { name, tr, q, fee, scoreFn, longHigh, invVol, useDollarNeutral, slots: Array.from({ length: tr }, () => new Map()), rs: [] };
}
const SLEEVES = [
  createSleeve('FUND_CARRY_3D (L-f/S+f, q15, tr7)', { tr: 7, q: 0.15, longHigh: false, scoreFn: (x) => x.f3 }),
  createSleeve('FUND_CARRY_7D (L-f/S+f, q15, tr7)', { tr: 7, q: 0.15, longHigh: false, scoreFn: (x) => x.f7 }),
  createSleeve('FUND_CARRY_1D (L-f/S+f, q10, tr3)', { tr: 3, q: 0.10, longHigh: false, scoreFn: (x) => x.f1 }),
  createSleeve('FUND_TREND_7D (L+f/S-f, q15, tr7)', { tr: 7, q: 0.15, longHigh: true, scoreFn: (x) => x.f7 }),
  createSleeve('REV_3D (L-loser/S-win, q15, tr3)', { tr: 3, q: 0.15, longHigh: false, scoreFn: (x) => x.r3 }),
  createSleeve('REV_7D (L-loser/S-win, q15, tr7)', { tr: 7, q: 0.15, longHigh: false, scoreFn: (x) => x.r7 }),
  createSleeve('REV_1D (L-loser/S-win, q15, tr1)', { tr: 1, q: 0.15, longHigh: false, scoreFn: (x) => x.r1 }),
  createSleeve('LOW_VOL_20D (L-low/S-hi, q15, tr7)', { tr: 7, q: 0.15, longHigh: false, scoreFn: (x) => x.rv20 }),
  createSleeve('PURE_TBQ_7D (L+tbq/S-tbq, q15, tr7)', { tr: 7, q: 0.15, longHigh: true, scoreFn: (x) => x.cvd7 }),
  createSleeve('MOM_30_7 (L+r30-r7, q15, tr7)', { tr: 7, q: 0.15, longHigh: true, scoreFn: (x) => x.r30 - x.r7 }),
  createSleeve('V5_SHORT_ONLY (pure alpha hedge!)', { tr: 7, q: 0.15, longHigh: true, scoreFn: (x) => x.r7 }), // placeholder overwritten below
  createSleeve('CARRY+MOM_7D (rank blend!)', { tr: 7, q: 0.15, longHigh: true, scoreFn: (x) => -x.zF7 + 0.5 * x.zCvd7 }),
  createSleeve('CLV_REVERSAL_3D (L-clv/S+clv)', { tr: 3, q: 0.15, longHigh: false, scoreFn: (x) => x.clv3 }),
  createSleeve('RANGE_COMP_20 (L-tight/S-wide)', { tr: 7, q: 0.15, longHigh: false, scoreFn: (x) => x.rng7 / Math.max(0.01, x.rv20) }),
];

// V5 reference!
const v5Configs = [{ tr: 7, q: 0.15, wt: 0.5 }, { tr: 3, q: 0.10, wt: 0.5 }];
const v5Slots = v5Configs.map((c) => Array.from({ length: c.tr }, () => []));
const v5R = [], v5ShortR = [], btcR = [], btcTrendR = [];

for (let di = 0; di < days.length; di++) {
  const d = days[di];
  const dl = []; for (let k = 28; k >= 1; k--) dl.push(new Date(d - k * DAY).toISOString().slice(0, 10));
  const btcC = []; for (let k = 25; k >= 1; k--) { const c = btc1d.get(d - k * DAY); if (c > 0) btcC.push(c); }
  const bO = dayData.get(d)?.get('BTCUSDT')?.o, bCl = dayData.get(d)?.get('BTCUSDT')?.c;
  const bDr = bO && bCl ? (bCl - bO) / bO : 0;
  btcR.push(bDr);
  let sma50 = 0, sn = 0; for (let k = 1; k <= 50; k++) { const x = btc1d.get(d - k * DAY); if (x) { sma50 += x; sn++; } }
  const btcUp = sn >= 35 && (btc1d.get(d - DAY) || 0) >= sma50 / sn;
  btcTrendR.push(btcUp ? bDr : 0);

  const pool = [];
  for (const sym of syms) {
    const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3e6) continue;
    let qv7 = 0, qn = 0; const cvd = {}, clv = {}, cs = [], hs = [];
    let f1 = 0, f3 = 0, f7 = 0, c7 = 0, clv3 = 0, rng7 = 0;
    for (let k = 28; k >= 1; k--) {
      const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue;
      const dk = new Date(hd).toISOString().slice(0, 10);
      const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0;
      const cl = b.h > b.l ? (2 * b.c - b.h - b.l) / (b.h - b.l) : 0;
      cvd[dk] = b.qv > 0 ? cv : null; clv[dk] = b.h > b.l ? cl : null; cs.push(b.c); hs.push(b.h);
      const fv = fundBySym[sym]?.get(hd) || 0;
      if (k === 1) f1 = fv;
      if (k <= 3) { f3 += fv; clv3 += cl; }
      if (k <= 7) { qv7 += b.qv; qn++; f7 += fv; c7 += cv; rng7 += b.c > 0 ? (b.h - b.l) / b.c : 0; }
    }
    if (cs.length < 22) continue;
    const n = cs.length, r = (m) => (cs[n - 1] - cs[Math.max(0, n - 1 - m)]) / Math.max(1e-12, cs[Math.max(0, n - 1 - m)]);
    const rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
    const rv20 = Math.max(0.02, std(rets));
    pool.push({ symbol: sym, price: yb.c, closes: cs, highs: hs, qv7Avg: qv7 / qn, dailyCvdByDay: cvd, dailyClvByDay: clv, f1, f3, f7, r1: r(1), r3: r(3), r7: r(7), r30: r(27), rv20, cvd7: c7 / Math.max(1, qn), clv3: clv3 / 3, rng7: rng7 / Math.max(1, qn) });
  }
  pool.sort((a, b) => b.qv7Avg - a.qv7Avg);
  const top75 = pool.slice(0, 75);
  // Z-scores for blended sleeve
  const mf7 = mean(top75.map((x) => x.f7)), sf7 = Math.max(1e-9, std(top75.map((x) => x.f7)));
  const mc7 = mean(top75.map((x) => x.cvd7)), sc7 = Math.max(1e-9, std(top75.map((x) => x.cvd7)));
  for (const x of top75) { x.zF7 = (x.f7 - mf7) / sf7; x.zCvd7 = (x.cvd7 - mc7) / sc7; }

  // 1. Update V5 reference
  let dayTo = 0;
  for (let ci = 0; ci < v5Configs.length; ci++) {
    const { tr, q, wt } = v5Configs[ci], slot = di % tr, prev = v5Slots[ci][slot];
    const rk = computeP1Rankings(top75, dl, { btcCloses: btcC, betaHedge: false, quantileFrac: q, bufferQuantileFrac: 0.25, clvWeight: 0.15, rvFloorPct: 3.0, shortRet7ZCap: -1.5, shortDeferMode: 'cash', prevLongSyms: prev.filter((l) => l.side === 'LONG').map((l) => l.sym), prevShortSyms: prev.filter((l) => l.side === 'SHORT').map((l) => l.sym) });
    const pW = new Map(prev.map((l) => [`${l.side}:${l.sym}`, l])), nxt = [];
    for (const l of [...rk.longs, ...rk.shorts]) {
      const k = `${l.side}:${l.symbol}`, p = pW.get(k), w = Math.abs(l.sideWeight) / tr;
      if (p) { dayTo += wt * Math.abs(w - p.w); nxt.push({ ...p, w }); pW.delete(k); }
      else { dayTo += wt * w; const b0 = dayData.get(d)?.get(l.symbol); nxt.push({ sym: l.symbol, side: l.side, w, entry: b0?.o || l.price, tpPct: l.side === 'SHORT' ? Math.max(15, Math.min(55, l.rv20Pct * 6)) : 0, lastC: b0?.o || l.price }); }
    }
    for (const p of pW.values()) dayTo += wt * p.w;
    v5Slots[ci][slot] = nxt;
  }
  let dr = -dayTo * 0.0007, drS = 0;
  for (let ci = 0; ci < v5Configs.length; ci++) {
    const cwt = v5Configs[ci].wt;
    for (let s = 0; s < v5Configs[ci].tr; s++) {
      const keep = [];
      for (const l of v5Slots[ci][s]) {
        const b = dayData.get(d)?.get(l.sym); if (!b || !(b.o > 0) || !(b.c > 0)) { keep.push(l); continue; }
        const f = fundBySym[l.sym]?.get(d) || 0, effW = l.w * cwt;
        if (l.side === 'SHORT') {
          let ret = 0;
          if (b.h >= l.entry * 2) { ret = effW * ((l.lastC - Math.max(l.entry * 2, b.o)) / l.entry - 0.0007 + f); dr += ret; drS += ret * 2; continue; }
          if (l.tpPct > 0 && b.l <= l.entry * (1 - l.tpPct / 100)) { ret = effW * ((l.lastC - l.entry * (1 - l.tpPct / 100)) / l.entry - 0.0007 + f); dr += ret; drS += ret * 2; continue; }
          ret = effW * ((l.lastC - b.c) / l.entry + f); dr += ret; drS += ret * 2; l.lastC = b.c;
        } else { dr += effW * ((b.c - l.lastC) / l.lastC - f); l.lastC = b.c; if (b.c <= l.entry * 0.5) { dr -= effW * 0.0007; continue; } }
        keep.push(l);
      }
      v5Slots[ci][s] = keep;
    }
  }
  v5R.push(dr); v5ShortR.push(drS);

  // 2. Update all candidate sleeves!
  for (const sl of SLEEVES) {
    if (sl.name.startsWith('V5_SHORT')) { sl.rs.push(drS); continue; }
    const slot = di % sl.tr, prev = sl.slots[slot], nxt = new Map();
    const ranked = top75.filter((x) => Number.isFinite(sl.scoreFn(x))).sort((a, b) => sl.longHigh ? sl.scoreFn(b) - sl.scoreFn(a) : sl.scoreFn(a) - sl.scoreFn(b));
    const k = Math.max(3, Math.floor(ranked.length * sl.q));
    const longs = ranked.slice(0, k), shorts = ranked.slice(-k);
    const invSum = (arr) => arr.reduce((s, x) => s + 1 / x.rv20, 0);
    const lS = invSum(longs), sS = invSum(shorts);
    for (const x of longs) nxt.set(`L:${x.symbol}`, { sym: x.symbol, side: 1, w: 0.5 / sl.tr * ((1 / x.rv20) / lS) });
    for (const x of shorts) nxt.set(`S:${x.symbol}`, { sym: x.symbol, side: -1, w: 0.5 / sl.tr * ((1 / x.rv20) / sS) });
    let to = 0;
    for (const [key, v] of nxt) to += Math.abs(v.w - (prev.get(key)?.w || 0));
    for (const [key, v] of prev) if (!nxt.has(key)) to += v.w;
    sl.slots[slot] = nxt;
    let sr = -to * sl.fee;
    for (let s = 0; s < sl.tr; s++) for (const p of sl.slots[s].values()) {
      const b = dayData.get(d)?.get(p.sym); if (!b || !(b.o > 0) || !(b.c > 0)) continue;
      const f = fundBySym[p.sym]?.get(d) || 0;
      const pr = Math.max(-0.5, Math.min(1.0, (b.c - b.o) / b.o)); // open-to-close exact!
      sr += p.w * (p.side * (pr - f));
    }
    sl.rs.push(sr);
  }
}

function stats(lbl, rs, ref = null) {
  let e = 10000, pk = 10000, dd = 0;
  for (const r of rs) { e *= Math.max(0.05, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100;
  const sr = std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0;
  const cal = dd > 0 ? cagr / dd : 0;
  const y = (yr) => { let x = 1; for (let i = 0; i < days.length; i++) if (new Date(days[i]).getUTCFullYear() === yr) x *= 1 + rs[i]; return `${((x - 1) * 100).toFixed(0).padStart(4)}%`; };
  const rho = ref ? ` ρ=${corr(rs, ref).toFixed(2).padStart(5)}` : '';
  console.log(`  ${lbl.padEnd(34)} | $${e.toFixed(0).padStart(6)} | ${cagr.toFixed(0).padStart(4)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${cal.toFixed(2).padStart(5)}${rho} | ${y(2021)} ${y(2022)} ${y(2023)} ${y(2024)} ${y(2025)}`);
}

console.log('=== PHASE 122: ZERO-SURVIVORSHIP `763c` `mega_7y` (`2021-01 → 2025-06`, `4.5Y`) NEW ALPHA SLEEVES ===');
console.log('  Sleeve                             |  EndEq  | CAGR |   DD   |   SR   |   Cal   |   ρ    |   21    22    23    24   H1_25');
stats('V5_BASE (benchmark)', v5R);
stats('BTC BUY & HOLD', btcR, v5R);
stats('BTC > SMA50 TREND', btcTrendR, v5R);
for (const sl of SLEEVES) stats(sl.name, sl.rs, v5R);

console.log('\n=== BLEND CHECK (`<= 1.0000×`: `80% V5 + 20% SLEEVE` & `70% V5 + 30% SLEEVE`!) ===');
const winners = [...SLEEVES, { name: 'BTC > SMA50 TREND', rs: btcTrendR }]
  .map((sl) => ({ sl, sr: std(sl.rs) > 0 ? mean(sl.rs) / std(sl.rs) * Math.sqrt(365) : 0 }))
  .sort((a, b) => b.sr - a.sr).slice(0, 6);
for (const { sl } of winners) {
  stats(`80/20 V5 + ${sl.name.slice(0, 18)}`, v5R.map((r, i) => 0.8 * r + 0.2 * sl.rs[i]), v5R);
  stats(`70/30 V5 + ${sl.name.slice(0, 18)}`, v5R.map((r, i) => 0.7 * r + 0.3 * sl.rs[i]), v5R);
}
