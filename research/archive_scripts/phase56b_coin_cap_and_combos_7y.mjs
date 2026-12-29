/**
 * PHASE 56B — Exact merged coin-weight distribution, coin-cap clipping (15/20/25/35/none),
 * DD-Brake scale sweep (0.5/0.6/0.7/0.8), and exact Risk Engine v2 production policy check
 * on 7Y zero-survivorship `P1_ENS_V5` alone & `P1_ENS_V5 + C1 20%` (2020-2026).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const P1D = path.join(os.homedir(), 'token_scanner_cache/mega_7y/1d');
const FUND = path.join(os.homedir(), 'token_scanner_cache/mega_7y/funding');
const DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

const files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), syms = [], fundBySym = {}, btcMap = new Map();
const btcRaw = JSON.parse(await fs.readFile(path.join(P1D, 'BTCUSDT.json'), 'utf8'));
for (const r of btcRaw) btcMap.set(Number(r[0]), Number(r[4]));

for (const f of files) {
  const sym = f.replace('.json', '');
  const arr = JSON.parse(await fs.readFile(path.join(P1D, f), 'utf8'));
  if (arr.length < 40) continue;
  syms.push(sym);
  for (const r of arr) {
    const t = Number(r[0]);
    if (!dayData.has(t)) dayData.set(t, new Map());
    dayData.get(t).set(sym, { o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), qv: Number(r[5] || 0), tbq: Number(r[7] || 0) });
  }
  try {
    const rf = JSON.parse(await fs.readFile(path.join(FUND, f), 'utf8'));
    const mp = new Map();
    for (const e of rf) { const t = Math.floor(Number(e[0]) / DAY) * DAY; mp.set(t, (mp.get(t) || 0) + Number(e[1])); }
    fundBySym[sym] = mp;
  } catch { fundBySym[sym] = new Map(); }
}

const days = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2020, 1, 1) && d <= Date.UTC(2026, 11, 25));

function runEnsWithCap(capFrac = Infinity) {
  const configs = [{ tr: 7, q: 0.15, wt: 0.5 }, { tr: 3, q: 0.10, wt: 0.5 }];
  const slotsArr = configs.map((c) => Array.from({ length: c.tr }, () => []));
  const v5Rets = [], maxCoinArr = [], gt20Days = [0, 0, 0, 0]; // >15, >20, >25, >35
  for (let di = 0; di < days.length - 1; di++) {
    const d = days[di];
    const dl = []; for (let k = 28; k >= 1; k--) dl.push(new Date(d - k * DAY).toISOString().slice(0, 10));
    const btcC = []; for (let k = 25; k >= 1; k--) { const c = btcMap.get(d - k * DAY); if (c > 0) btcC.push(c); }
    const pool = [];
    for (const sym of syms) {
      const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3_000_000) continue;
      let qv7 = 0, qn = 0; const cvd = {}, clv = {}, cs = [], hs = [];
      for (let k = 28; k >= 1; k--) {
        const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue;
        const dk = new Date(hd).toISOString().slice(0, 10);
        cvd[dk] = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : null;
        clv[dk] = b.h > b.l ? (2 * b.c - b.h - b.l) / (b.h - b.l) : null;
        cs.push(b.c); hs.push(b.h); if (k <= 7) { qv7 += b.qv; qn++; }
      }
      if (cs.length < 18) continue;
      pool.push({ symbol: sym, price: yb.c, closes: cs, highs: hs, qv7Avg: qv7 / qn, dailyCvdByDay: cvd, dailyClvByDay: clv });
    }
    pool.sort((a, b) => b.qv7Avg - a.qv7Avg);
    const top75 = pool.slice(0, 75);

    let dayTo = 0;
    for (let ci = 0; ci < configs.length; ci++) {
      const { tr, q } = configs[ci];
      const slot = di % tr, prev = slotsArr[ci][slot];
      const rk = computeP1Rankings(top75, dl, {
        btcCloses: btcC, betaHedge: false, quantileFrac: q, bufferQuantileFrac: 0.25,
        clvWeight: 0.15, rvFloorPct: 3.0, shortRet7ZCap: -1.5, shortDeferMode: 'cash',
        prevLongSyms: prev.filter((l) => l.side === 'LONG').map((l) => l.sym),
        prevShortSyms: prev.filter((l) => l.side === 'SHORT').map((l) => l.sym)
      });
      const pW = new Map(prev.map((l) => [`${l.side}:${l.sym}`, l]));
      const nxt = [];
      for (const l of [...rk.longs, ...rk.shorts]) {
        const k = `${l.side}:${l.symbol}`, p = pW.get(k), w = Math.abs(l.sideWeight) / tr;
        if (p) { dayTo += configs[ci].wt * Math.abs(w - p.w); nxt.push({ ...p, w }); pW.delete(k); }
        else {
          dayTo += configs[ci].wt * w; const b0 = dayData.get(d)?.get(l.symbol);
          nxt.push({ sym: l.symbol, side: l.side, w, entry: b0?.o || l.price, tpPct: l.side === 'SHORT' ? Math.max(15, Math.min(55, l.rv20Pct * 6)) : 0, lastC: b0?.o || l.price });
        }
      }
      for (const p of pW.values()) dayTo += configs[ci].wt * p.w;
      slotsArr[ci][slot] = nxt;
    }

    // Exact merged per-coin signed weight across both sleeves & all active tranches
    const cSum = new Map();
    for (let ci = 0; ci < configs.length; ci++) {
      for (const sl of slotsArr[ci]) {
        for (const l of sl) cSum.set(l.sym, (cSum.get(l.sym) || 0) + configs[ci].wt * (l.side === 'LONG' ? l.w : -l.w));
      }
    }
    const maxW = Math.max(0, ...[...cSum.values()].map(Math.abs));
    maxCoinArr.push(maxW);
    if (maxW > 0.15) gt20Days[0]++;
    if (maxW > 0.20) gt20Days[1]++;
    if (maxW > 0.25) gt20Days[2]++;
    if (maxW > 0.35) gt20Days[3]++;

    // Proportional coin-cap clipping (scales down only coins exceeding capFrac)
    const capScale = new Map();
    for (const [sym, netW] of cSum.entries()) {
      const a = Math.abs(netW);
      if (a > capFrac) capScale.set(sym, capFrac / a);
    }

    let dr = -dayTo * 0.0007;
    for (let ci = 0; ci < configs.length; ci++) {
      const cwt = configs[ci].wt;
      for (let s = 0; s < configs[ci].tr; s++) {
        const keep = [];
        for (const l of slotsArr[ci][s]) {
          const effW = l.w * cwt * (capScale.get(l.sym) ?? 1);
          const b = dayData.get(d)?.get(l.sym); if (!b || !(b.o > 0) || !(b.c > 0)) { keep.push(l); continue; }
          const f = fundBySym[l.sym]?.get(d) || 0;
          if (l.side === 'SHORT') {
            if (b.h >= l.entry * 2) { const fill = Math.max(l.entry * 2, b.o); dr += effW * ((l.lastC - fill) / l.entry - 0.0007 + f); continue; }
            if (l.tpPct > 0 && b.l <= l.entry * (1 - l.tpPct / 100)) { const tpPx = l.entry * (1 - l.tpPct / 100); dr += effW * ((l.lastC - tpPx) / l.entry - 0.0007 + f); continue; }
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
    v5Rets.push(dr);
  }
  return { v5Rets, maxCoinArr, gt20Days };
}

function stats(label, rs) {
  let eq = 10_000, pk = 10_000, dd = 0;
  for (const r of rs) { eq *= Math.max(0.01, 1 + r); pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); }
  const cagr = ((eq / 10_000) ** (365 / rs.length) - 1) * 100;
  const sr = std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0;
  const cal = dd > 0 ? cagr / dd : 0;
  console.log(`${label.padEnd(36)} | $${eq.toFixed(0).padStart(9)} | CAGR ${cagr.toFixed(1).padStart(5)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2).padStart(5)}`);
}

// Compute C1 series once
const c1R = []; let c1Ep = null;
for (let di = 1; di < days.length; di++) {
  const d = days[di], dp = days[di - 1];
  const mNow = dayData.get(d), mPrev = dayData.get(dp);
  let tot = 0, dropped = 0; const cands = [];
  for (const [sym, b] of mNow) {
    const p = mPrev?.get(sym); if (!p || !(p.c > 0) || !(b.c > 0) || b.qv < 3_000_000) continue;
    tot++; const r = b.c / p.c - 1; if (r <= -0.15) { dropped++; cands.push({ sym, r }); }
  }
  let dr = 0;
  if (c1Ep) {
    for (const l of c1Ep.legs) {
      const b = mNow.get(l.sym), p = mPrev?.get(l.sym);
      if (b && p && p.c > 0) dr += l.w * (b.c / p.c - 1);
      else if (!b) dr += l.w * -0.9;
    }
    if (di - c1Ep.startDi >= 2) { dr -= 0.0007; c1Ep = null; }
  } else if (tot >= 10 && dropped / tot >= 0.15 && cands.length >= 2) {
    cands.sort((a, b) => a.r - b.r);
    const pick = cands.slice(0, 50);
    c1Ep = { startDi: di, legs: pick.map((x) => ({ sym: x.sym, w: 1 / pick.length })) };
    dr -= 0.0007;
  }
  c1R.push({ r: dr, active: Boolean(c1Ep) });
}

console.log('=== PHASE 56B: EXACT MERGED SINGLE-COIN WEIGHT & CAP CLIPPING (7Y, 756 coins) ===');
let baseX6 = null, baseV5 = null;
for (const cap of [Infinity, 0.30, 0.25, 0.20, 0.15, 0.12]) {
  const out = runEnsWithCap(cap);
  if (cap === Infinity) {
    const s = [...out.maxCoinArr].sort((a, b) => a - b);
    const n = s.length;
    console.log(`Merged P1_ENS_V5 max coin weight: P50=${(s[Math.floor(n*0.5)]*100).toFixed(1)}% P90=${(s[Math.floor(n*0.9)]*100).toFixed(1)}% P95=${(s[Math.floor(n*0.95)]*100).toFixed(1)}% P99=${(s[Math.floor(n*0.99)]*100).toFixed(1)}% MAX=${(s.at(-1)*100).toFixed(1)}%`);
    console.log(`Days >15%: ${out.gt20Days[0]}/${n} (${(out.gt20Days[0]/n*100).toFixed(1)}%) | >20%: ${out.gt20Days[1]} (${(out.gt20Days[1]/n*100).toFixed(1)}%) | >25%: ${out.gt20Days[2]} (${(out.gt20Days[2]/n*100).toFixed(1)}%) | >35%: ${out.gt20Days[3]} (${(out.gt20Days[3]/n*100).toFixed(1)}%)`);
    baseV5 = out.v5Rets;
  }
  const x6 = out.v5Rets.map((r, i) => (c1R[i]?.active ? 0.8 * r + 0.2 * c1R[i].r : r));
  if (cap === Infinity) baseX6 = x6;
  stats(`V5+C1 cap=${cap === Infinity ? 'NONE' : `${(cap*100).toFixed(0)}%`}`, x6);
}

console.log('\n=== PHASE 56B: V2 POLICY COMBOS (NO VT DRAG) ON V5+C1 & V5-ONLY ===');
function applyPolicy(base, { ddEnter = 0, ddExit = 0, ddScale = 1, dlThrPct = 0, dlDays = 3, dlScale = 0.5 } = {}) {
  let eq = 10_000, pk = 10_000, prev = 1, brake = false, dlLeft = 0;
  return base.map((br) => {
    const curDd = pk > 0 ? ((pk - eq) / pk) * 100 : 0;
    if (ddEnter > 0) brake = brake ? curDd > ddExit : curDd >= ddEnter;
    let sc = 1;
    if (brake) sc = Math.min(sc, ddScale);
    if (dlLeft > 0) { sc = Math.min(sc, dlScale); dlLeft--; }
    const r = br * sc - Math.abs(sc - prev) * 0.0007;
    prev = sc; eq *= Math.max(0.01, 1 + r); pk = Math.max(pk, eq);
    if (dlThrPct < 0 && r * 100 <= dlThrPct) dlLeft = dlDays;
    return r;
  });
}

stats('V5-ONLY BASE (no brake)', baseV5);
stats('V5-ONLY DD12/6->0.6x', applyPolicy(baseV5, { ddEnter: 12, ddExit: 6, ddScale: 0.6 }));
stats('V5-ONLY DD12/6->0.6x + DL-5/-10', applyPolicy(baseV5, { ddEnter: 12, ddExit: 6, ddScale: 0.6, dlThrPct: -5, dlDays: 3, dlScale: 0.5 }));
stats('V5+C1 BASE (no brake)', baseX6);
stats('V5+C1 DD12/6->0.5x', applyPolicy(baseX6, { ddEnter: 12, ddExit: 6, ddScale: 0.5 }));
stats('V5+C1 DD12/6->0.6x', applyPolicy(baseX6, { ddEnter: 12, ddExit: 6, ddScale: 0.6 }));
stats('V5+C1 DD12/6->0.7x', applyPolicy(baseX6, { ddEnter: 12, ddExit: 6, ddScale: 0.7 }));
stats('V5+C1 DD12/6->0.6x + DL-5%(3d)', applyPolicy(baseX6, { ddEnter: 12, ddExit: 6, ddScale: 0.6, dlThrPct: -5, dlDays: 3, dlScale: 0.5 }));
stats('V5+C1 DD12/6->0.6x + DL-7%(3d)', applyPolicy(baseX6, { ddEnter: 12, ddExit: 6, ddScale: 0.6, dlThrPct: -7, dlDays: 3, dlScale: 0.5 }));
stats('V5+C1 DD15/7.5->0.6x + DL-5%(3d)', applyPolicy(baseX6, { ddEnter: 15, ddExit: 7.5, ddScale: 0.6, dlThrPct: -5, dlDays: 3, dlScale: 0.5 }));
