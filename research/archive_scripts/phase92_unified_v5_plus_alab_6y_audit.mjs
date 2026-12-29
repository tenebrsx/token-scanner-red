/**
 * PHASE 92 — FULL 6-YEAR (`2021–2024` + `H1 2025` + `18M 2025–2026`) BACKTEST OF
 *   `50/50 V5 + PHYS_10S (SL8/50)` vs `V5 SOLO` vs `SAFE_7Y` vs `SAFE_20S_C5` vs `APEX_V2` vs `APEX_ML_EXIT`!
 *
 * Tests under `G0`, `G10`, AND `G20` (`GAP+20%` nuclear slippage on `A-Lab` SL legs!)
 * Uses REAL `computeP1Rankings` from `src/backtest/shadowWalletPerpCvd.js` on `763`-coin zero-survivorship `mega_7y`
 * for `2021–2025 H1`, and exact `phase54_v5_18m_daily.json` + `phase54_events_18m.json` for `18M` (`2025–2026`)!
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
const exitModel = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_exit_logit.json', 'utf8'));
const BAR_MS = 15 * 60_000, HOUR_MS = 3_600_000, DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const corr = (x, y) => { const mx = mean(x), my = mean(y); let n = 0, dx = 0, dy = 0; for (let i = 0; i < x.length; i++) { const a = x[i] - mx, b = y[i] - my; n += a * b; dx += a * a; dy += b * b; } return dx > 0 && dy > 0 ? n / Math.sqrt(dx * dy) : 0; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
function predCapSlProb(fMap) {
  const m = exitModel.capSlHazardLogit; let z = m.b0;
  for (let i = 0; i < m.features.length; i++) {
    const v = Number(fMap[m.features[i]]); if (!Number.isFinite(v)) return 0;
    z += Math.max(-5, Math.min(5, (v - m.mu[i]) / m.sd[i])) * m.w[i];
  }
  return sig(z);
}

// ---------- PART 1: EXACT `18M` (`2025–2026`, `542d`, `15m` MTM) `V5 + A-LAB` (`G0 / G10 / G20`) ----------
const { events: ev18 } = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_events_18m.json'), 'utf8'));
const v5Raw18 = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_v5_18m_daily.json'), 'utf8'));
const v5ByDay18 = new Map(v5Raw18.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const days18 = [...v5ByDay18.keys()].sort();
const v5Ret18 = days18.map((d) => v5ByDay18.get(d) || 0);
const T0_18 = Date.parse(days18[0] + 'T00:00:00Z'), T1_18 = Date.parse(days18.at(-1) + 'T23:45:00Z');
const atrP = (e) => (e.atr || 0) / Math.max(1e-9, e.nextOpen) * 100;
const physMult = (e) => e.code === 'FLIP_SHORT' ? (atrP(e) >= 3.5 ? 1.5 : (atrP(e) < 2 ? 0.5 : 1.0)) : (e.breadth < 30 ? 1.5 : (e.breadth >= 55 ? 0.5 : 1.0));

function sim18Leg(ev, { slAtr = 8, slCapPct = 0.50, gap = 0, fundCut = 0 } = {}) {
  const entry = ev.nextOpen; if (!(entry > 0) || !ev.fwd?.length) return null;
  const isS = ev.dir === 'SHORT', atr = ev.atr || entry * 0.015;
  const dist = Math.min(entry * slCapPct, Math.max(entry * 0.02, atr * slAtr));
  const sl = isS ? entry + dist : entry - dist, tp = !isS ? entry * 2 : 0;
  const feeRt = gap > 0 ? 0.50 : 0.12, slip = gap > 0 ? 0.50 + gap : 0.20;
  let xp = entry, cf = 0, ei = 0; const lim = Math.min(192, ev.fwd.length); const path = [];
  for (let f = 0; f < lim; f++) {
    const [o, h, l, c, bf] = ev.fwd[f]; cf += bf;
    if (isS ? h >= sl : l <= sl) {
      xp = isS ? Math.max(sl, o) * (1 + slip / 100) : Math.min(sl, o) * (1 - slip / 100);
      ei = f; const r = (isS ? (entry - xp) / entry : (xp - entry) / entry) * 100 + (isS ? cf * 100 : -cf * 100) - feeRt;
      path.push(r); return { r, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
    }
    if (tp > 0 && h >= tp) {
      xp = tp; ei = f; const r = 100 - cf * 100 - (gap > 0 ? 0.45 : 0.09);
      path.push(r); return { r, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
    }
    const fAcc = isS ? cf * 100 : -cf * 100;
    const gCl = (isS ? (entry - c) / entry : (c - entry) / entry) * 100;
    if (fundCut > 0 && isS && fAcc <= -fundCut) {
      ei = f; const r = gCl + fAcc - feeRt; path.push(r); return { r, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
    }
    path.push(gCl + fAcc - feeRt * 0.5);
    if (f === lim - 1) { xp = c; ei = f; }
  }
  const r = (isS ? (entry - xp) / entry : (xp - entry) / entry) * 100 + (isS ? cf * 100 : -cf * 100) - feeRt;
  return { r, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
}

function run18Book(cfg, gap = 0) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), capDay = new Map(), trades = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (cfg.brk && d >= 15) brk = true; else if (cfg.brk && d <= 7.5) brk = false; cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1); } };
  for (const ev of ev18) {
    fl(ev.ts);
    const isC = ev.code === 'CAPITULATION_FLIP';
    if (!((ev.code === 'FLIP_SHORT' && ev.fundRate < 0) || (isC && ev.oiChg4h < 0))) continue;
    if (isC && cfg.skipBr && ev.breadth >= cfg.skipBr) continue;
    const dk = new Date(ev.ts).toISOString().slice(0, 10);
    if (isC && cfg.maxCapDay && (capDay.get(dk) || 0) >= cfg.maxCapDay) continue;
    if (act.has(ev.sym) || (cd.get(ev.sym) || 0) > ev.ts || open.length >= cfg.maxOpen) continue;
    const used = open.reduce((s, o) => s + o.m, 0);
    const rawM = eq * cfg.pctEq * (cfg.phys ? physMult(ev) : 1) * (isC ? (cfg.capWt ?? 1) : 1) * (brk ? 0.5 : 1);
    const m = cfg.phys ? Math.min(eq - used, rawM) : rawM;
    if (eq - used < m || m < Math.max(10, cfg.phys ? rawM * 0.5 : 10)) continue;
    const o = sim18Leg(ev, { slAtr: cfg.slAtr, slCapPct: cfg.slCapPct, gap, fundCut: cfg.fundCut || 0 }); if (!o) continue;
    const pnl = Math.max(-m, m * (o.r / 100));
    if (isC) capDay.set(dk, (capDay.get(dk) || 0) + 1);
    const tr = { sym: ev.sym, ts: ev.ts, exitTs: o.exitTs, m, pnl, path: o.path };
    act.add(ev.sym); open.push(tr); trades.push(tr);
  }
  fl(1e15);
  const nB = Math.ceil((T1_18 - T0_18) / BAR_MS) + 2;
  const rd = new Float64Array(nB + 2), mc = new Float64Array(nB), ut = new Float64Array(nB);
  for (const t of trades) {
    const s = Math.max(0, Math.floor((t.ts - T0_18) / BAR_MS)), e = Math.min(nB - 1, s + t.path.length - 1);
    for (let k = 0; k < t.path.length - 1; k++) { const b = s + k; if (b >= nB) break; mc[b] += Math.max(-t.m, t.m * (t.path[k] / 100)); ut[b] += t.m; }
    rd[Math.min(nB, e)] += t.pnl;
  }
  let rr = 1000, prevEq = 1000, lastD = -1, uSum = 0, uN = 0;
  const dRet = new Array(days18.length).fill(0);
  for (let b = 0; b < nB; b++) {
    rr += rd[b]; const ec = rr + mc[b]; uSum += ec > 0 ? ut[b] / ec : 0; uN++;
    const di = Math.floor((b * BAR_MS) / DAY);
    if (di >= 0 && di < days18.length && di !== lastD && b % 96 === 95) { dRet[di] = prevEq > 0 ? (ec - prevEq) / prevEq : 0; prevEq = ec; lastD = di; }
  }
  return { eq, dd, dRet, avgUtil: uN ? (uSum / uN) * 100 : 0, tr: trades.length };
}

function summarize(lbl, rs, dList, start = 10000) {
  let e = start, pk = start, dd = 0, worst = 0;
  const byYr = new Map();
  for (let i = 0; i < rs.length; i++) {
    const r = Math.max(-0.99, rs[i]); worst = Math.min(worst, r);
    const prev = e; e *= (1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100);
    const yr = dList[i].slice(0, 4); byYr.set(yr, (byYr.get(yr) || 0) + (e - prev));
  }
  const cagr = ((e / start) ** (365 / rs.length) - 1) * 100;
  const sr = std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0;
  const cal = dd > 0 ? cagr / dd : 0;
  const yStr = [...byYr.entries()].sort().map(([y, v]) => `${y}:${v >= 0 ? '+' : ''}${((v / start) * 100).toFixed(0)}%`).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | CAGR ${cagr.toFixed(0).padStart(4)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2).padStart(5)} | w ${(worst * 100).toFixed(1)}%`);
}
const mix = (wV5, rV, rA, extra = 0) => rV.map((v, i) => wV5 * v + (1 - wV5 + extra) * rA[i]);

console.log('=== PART 1: `18M` (`2025–2026`, `542d`, `$10k` START, `G0 / G10 / G20` ON `A-LAB` LEGS!) ===');
const B18 = [
  ['PHYS_10S (SL6/35)', { maxOpen: 10, pctEq: 0.10, slAtr: 6, slCapPct: 0.35, phys: true }],
  ['PHYS_10S (SL8/50)', { maxOpen: 10, pctEq: 0.10, slAtr: 8, slCapPct: 0.50, phys: true }],
  ['SAFE_7Y  (SL8, br<55, 3C/d, Brk)', { maxOpen: 10, pctEq: 0.10, slAtr: 8, slCapPct: 0.50, skipBr: 55, maxCapDay: 3, brk: true }],
  ['SAFE_20S_C5 (20s, br<55, CAP.5)', { maxOpen: 20, pctEq: 0.05, slAtr: 8, slCapPct: 0.50, skipBr: 55, capWt: 0.5, brk: true }]
];
const p5 = [...v5Ret18].sort((a, b) => a - b)[Math.floor(v5Ret18.length * 0.05)];
for (const gap of [0, 10, 20]) {
  console.log(`\n--- 18M GAP+${gap}% ---`);
  if (gap === 0) summarize('100% V5 (solo)', v5Ret18, days18);
  for (const [nm, cfg] of B18) {
    const o = run18Book(cfg, gap);
    summarize(`100% ${nm}`, o.dRet, days18, 10000);
    summarize(`50/50 V5 + ${nm}`, mix(0.5, v5Ret18, o.dRet), days18, 10000);
    if (gap === 0) {
      const tail = o.dRet.filter((_, i) => v5Ret18[i] <= p5);
      console.log(`      ↳ solo util=${o.avgUtil.toFixed(1)}% tr=${o.tr} | ρ(V5)=${corr(v5Ret18, o.dRet).toFixed(3)} | E[A|V5≤P5]=+${(mean(tail) * 100).toFixed(2)}%/d`);
    }
  }
}

// ---------- PART 2: TRUE `4.5Y` (`2021-01-01` → `2025-06-30`) ZERO-SURVIVORSHIP `mega_7y` `V5` + `A-LAB` ----------
console.log('\nLoading 763-coin mega_7y for V5 + 2021-2024 (387c 1h) + H1 2025 (155c 15m)...');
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
const v5ByDayLong = new Map();
for (let di = 0; di < v5DaysAll.length - 1; di++) {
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
  v5ByDayLong.set(new Date(d).toISOString().slice(0, 10), dr);
}

// Load 2021-2024 1h + H1 2025 15m A-Lab trade paths!
const CH = new Set(exitModel.checkpointsHours);
function extractPaths(kl, k, fi, fl, ePx, isS, sl, tp, ts, flushAt, brAt, chg, atrPct, isCap, stepBars = 1) {
  const bars = []; let q = fi + 1, cf = 0;
  for (let h = 1; h <= 48; h++) {
    const endIdx = k + h * stepBars; if (endIdx >= kl.length) break;
    let hi = -Infinity, lo = Infinity, op = +kl[k + (h - 1) * stepBars + 1][1], cl = +kl[endIdx][4];
    for (let j = k + (h - 1) * stepBars + 1; j <= endIdx; j++) { const bj = kl[j]; if (+bj[2] > hi) hi = +bj[2]; if (+bj[3] < lo) lo = +bj[3]; }
    const bts = +kl[endIdx][0];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    bars.push({ h, o: op, hPx: hi, lPx: lo, c: cl, ts: bts, cf, fl: flushAt(bts), br: brAt(bts) });
  }
  return { ts, isS, isCap, ePx, sl, tp, bars, chg, atrPct };
}
function simLongPath(tr, { slMult = 1.0, slCap = 0.50, gap = 0, fundCut = 0, useLogit = false } = {}) {
  const rawD = Math.abs(tr.sl - tr.ePx) * slMult;
  const dist = Math.min(tr.ePx * slCap, Math.max(tr.ePx * 0.02, rawD));
  const sl = tr.isS ? tr.ePx + dist : tr.ePx - dist;
  const feeRt = gap > 0 ? 0.50 : 0.12, slip = gap > 0 ? 0.50 + gap : 0.20;
  let mfe = 0; const dRets = [];
  for (let i = 0; i < tr.bars.length; i++) {
    const b = tr.bars[i];
    const fav = tr.isS ? (tr.ePx - b.lPx) / tr.ePx * 100 : (b.hPx - tr.ePx) / tr.ePx * 100;
    if (fav > mfe) mfe = fav;
    const dk = new Date(b.ts).toISOString().slice(0, 10);
    if (tr.isS ? b.hPx >= sl : b.lPx <= sl) {
      const xp = tr.isS ? Math.max(sl, b.o) * (1 + slip / 100) : Math.min(sl, b.o) * (1 - slip / 100);
      const r = (tr.isS ? (tr.ePx - xp) / tr.ePx : (xp - tr.ePx) / tr.ePx) * 100 + (tr.isS ? b.cf : -b.cf) * 100 - feeRt;
      return { r, exitTs: b.ts, exitDay: dk };
    }
    if (tr.tp > 0 && b.hPx >= tr.tp) return { r: 100 - b.cf * 100 - (gap > 0 ? 0.45 : 0.09), exitTs: b.ts, exitDay: dk };
    const curR = (tr.isS ? (tr.ePx - b.c) / tr.ePx : (b.c - tr.ePx) / tr.ePx) * 100;
    const cfR = (tr.isS ? b.cf : -b.cf) * 100;
    if (fundCut > 0 && !tr.isCap && cfR <= -fundCut) return { r: curR + cfR - feeRt, exitTs: b.ts, exitDay: dk };
    if (useLogit && tr.isCap && CH.has(b.h)) {
      const p4 = i >= 4 ? tr.bars[i - 4].c : tr.ePx;
      if (predCapSlProb({ curR, mfe, giveback: mfe - curR, mom4h: ((b.c - p4) / p4) * 100, slLeftPct: ((b.c - sl) / tr.ePx) * 100, atrPct: tr.atrPct, flushNow: b.fl, brNow: b.br, fracTime: b.h / 48 }) >= exitModel.threshold) {
        return { r: curR + cfR - feeRt, exitTs: b.ts, exitDay: dk };
      }
    }
    if (i === tr.bars.length - 1) return { r: curR + cfR - feeRt, exitTs: b.ts, exitDay: dk };
  }
  return { r: 0, exitTs: tr.ts, exitDay: new Date(tr.ts).toISOString().slice(0, 10) };
}

async function load21to24() {
  const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding');
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const fC = new Map(), gC = new Map(), tC = new Map(), ld = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 150 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  const flAt = (ts) => { const t = tC.get(ts) || 0; return t ? ((fC.get(ts) || 0) / t) * 100 : 0; };
  const brAt = (ts) => { const t = tC.get(ts) || 0; return t ? ((gC.get(ts) || 0) / t) * 100 : 50; };
  const btcM = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
  const trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0;
    for (let k = 48; k < kl.length - 50; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 });
      const code = res.state?.code; if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP')) continue;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const atr1h = calcAtr(slc, 14) || ePx * 0.03, isS = code === 'FLIP_SHORT';
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr1h * 4)), sl = isS ? ePx + dist : ePx - dist, tp = !isS ? ePx * 2 : 0;
      const tr = extractPaths(kl, k, fi, fl, ePx, isS, sl, tp, ts, flAt, brAt, chg, (atr1h / ePx) * 50, !isS, 1);
      tr.sym = sym; tr.code = code; tr.qv = qv; tr.br = brAt(ts); tr.flushRate = flAt(ts); tr.atrPctLive = (atr1h / ePx) * 50;
      trs.push(tr);
    }
  }
  return trs;
}

async function loadH1_25() {
  const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
  const symMonths = new Map();
  for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!symMonths.has(m[1])) symMonths.set(m[1], []); symMonths.get(m[1]).push({ dir, mo: m[2] }); } }
  const syms = [...symMonths.keys()].filter((s) => symMonths.get(s).length >= 3).sort();
  const parseK = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], c = +p[4]; if (ts > 0 && c > 0) o.push([ts, +p[1], +p[2], +p[3], c, +p[5] || 0, +p[7] || 0, +p[9] || 0]); } return o; };
  const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; };
  const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of parseK(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]);
  const fC = new Map(), gC = new Map(), tC = new Map(), ld = [];
  for (let i = 0; i < syms.length; i += 12) {
    const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => {
      let kl = [], fl = [];
      for (const { dir, mo } of symMonths.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); kl.push(...parseK(kc)); fl.push(...parseF(fc)); }
      kl.sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); if (kl.length < 300) return null;
      for (let k = 96; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 96][4]) / Math.max(1e-12, kl[k - 96][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
      return { sym, kl, fl };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  const flAt = (ts) => { const t = tC.get(ts) || 0; return t ? ((fC.get(ts) || 0) / t) * 100 : 0; };
  const brAt = (ts) => { const t = tC.get(ts) || 0; return t ? ((gC.get(ts) || 0) / t) * 100 : 50; };
  const trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0;
    for (let k = 96; k < kl.length - 194; k++) {
      const r = kl[k], ts = r[0], cl = r[4], r24 = kl[k - 96][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 96]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5], takerBuy: b[7] }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
      const rv = slc.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-6).map((c) => c.high)) > Math.max(...slc.slice(-12, -6).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 1.0, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 });
      const code = res.state?.code; if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP')) continue;
      const ePx = kl[k + 1][1]; if (!(ePx > 0)) continue;
      const atr = calcAtr(slc, 14) || ePx * 0.015, isS = code === 'FLIP_SHORT';
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 8)), sl = isS ? ePx + dist : ePx - dist, tp = !isS ? ePx * 2 : 0;
      const tr = extractPaths(kl, k, fi, fl, ePx, isS, sl, tp, ts, flAt, brAt, chg, (atr / ePx) * 100, !isS, 4);
      tr.sym = sym; tr.code = code; tr.qv = qv; tr.br = brAt(ts); tr.flushRate = flAt(ts); tr.atrPctLive = (atr / ePx) * 100;
      trs.push(tr);
    }
  }
  return trs;
}

const [t21, tH1] = await Promise.all([load21to24(), loadH1_25()]);
const allTr = [...t21, ...tH1];
const byTs = new Map(); for (const t of allTr) { if (!byTs.has(t.ts)) byTs.set(t.ts, []); byTs.get(t.ts).push(t); }
const tsList = [...byTs.keys()].sort((a, b) => a - b);
const longDays = [...v5ByDayLong.keys()].sort();
const v5RetLong = longDays.map((d) => v5ByDayLong.get(d) || 0);

function runLongBook(cfg, gap = 0) {
  let eq = 1000, pk = 1000, brk = false, open = [], act = new Set(), cd = new Map(), capDay = new Map();
  const pnlByDay = new Map();
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; pnlByDay.set(t.exitDay, (pnlByDay.get(t.exitDay) || 0) + t.pnl); if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; if (cfg.brk && d >= 15) brk = true; else if (cfg.brk && d <= 7.5) brk = false; cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1); } };
  for (const ts of tsList) {
    fl(ts);
    const batch = byTs.get(ts).sort((a, b) => cfg.rank === 'chg' ? a.chg - b.chg : b.qv - a.qv);
    const dk = new Date(ts).toISOString().slice(0, 10);
    for (const tr of batch) {
      if (tr.isCap && cfg.skipBr && tr.br >= cfg.skipBr) continue;
      if (tr.isCap && cfg.minFl && tr.flushRate < cfg.minFl) continue;
      if (tr.isCap && cfg.maxCapChg != null && tr.chg > cfg.maxCapChg) continue;
      if (tr.isCap && cfg.maxCapDay && (capDay.get(dk) || 0) >= cfg.maxCapDay) continue;
      if (act.has(tr.sym) || (cd.get(tr.sym) || 0) > ts || open.length >= cfg.maxOpen) continue;
      const pm = cfg.phys ? (tr.isS ? (tr.atrPctLive >= 3.5 ? 1.5 : (tr.atrPctLive < 2 ? 0.5 : 1)) : (tr.br < 30 ? 1.5 : (tr.br >= 55 ? 0.5 : 1))) : 1;
      const rawM = eq * (tr.isCap ? cfg.capPct : cfg.fsPct) * pm * (brk ? 0.5 : 1);
      const used = open.reduce((s, o) => s + o.m, 0);
      const m = cfg.phys ? Math.min(eq - used, rawM) : rawM;
      if (eq - used < m || m < Math.max(10, cfg.phys ? rawM * 0.5 : 10)) continue;
      const o = simLongPath(tr, { slMult: cfg.slMult ?? 1, slCap: cfg.slCap ?? 0.50, gap, fundCut: cfg.fundCut || 0, useLogit: Boolean(cfg.logit) });
      if (tr.isCap) capDay.set(dk, (capDay.get(dk) || 0) + 1);
      act.add(tr.sym); open.push({ sym: tr.sym, exitTs: o.exitTs, exitDay: o.exitDay, m, pnl: Math.max(-m, m * (o.r / 100)) });
    }
  }
  fl(1e15);
  let e = 1000;
  const dRet = longDays.map((d) => { const p = pnlByDay.get(d) || 0; const r = e > 0 ? p / e : 0; e = Math.max(1, e + p); return r; });
  return { eq: e, dRet };
}

console.log('\n=== PART 2: UNBROKEN `4.5Y` (`2021-01` → `2025-06`, `1,641d`, `$10k` START, `763c` `V5` + `387c/155c` `A-LAB`) ===');
const BL = [
  ['PHYS_10S (SL8/50)',       { maxOpen: 10, fsPct: 0.10, capPct: 0.10, phys: true, slMult: 1, slCap: 0.50 }],
  ['SAFE_7Y (SL8, br<55,3C)', { maxOpen: 10, fsPct: 0.10, capPct: 0.10, skipBr: 55, maxCapDay: 3, brk: true }],
  ['SAFE_20S_C5 (5/2.5)',     { maxOpen: 20, fsPct: 0.05, capPct: 0.025, skipBr: 55, brk: true }],
  ['APEX_V2 (5/5, fCut5)',    { maxOpen: 20, fsPct: 0.05, capPct: 0.05, skipBr: 55, minFl: 50, maxCapChg: -20, rank: 'chg', brk: true, fundCut: 5 }],
  ['APEX_ML_EXIT (V2+Log35)', { maxOpen: 20, fsPct: 0.05, capPct: 0.05, skipBr: 55, minFl: 50, maxCapChg: -20, rank: 'chg', brk: true, fundCut: 5, logit: true }]
];
for (const gap of [0, 10, 20]) {
  console.log(`\n--- 4.5Y (2021–2025 H1) GAP+${gap}% ---`);
  if (gap === 0) summarize('100% V5 (solo, 763c)', v5RetLong, longDays);
  for (const [nm, cfg] of BL) {
    const o = runLongBook(cfg, gap);
    summarize(`100% ${nm}`, o.dRet, longDays, 10000);
    summarize(`50/50 V5 + ${nm}`, mix(0.5, v5RetLong, o.dRet), longDays, 10000);
    if (nm.startsWith('APEX_ML') || nm.startsWith('APEX_V2')) {
      summarize(`80/20 V5 + ${nm}`, mix(0.8, v5RetLong, o.dRet), longDays, 10000);
    }
  }
}

// Year-by-year comparison at G0 and G20 for 50/50 V5 + PHYS_10S(SL8/50) vs 50/50 V5 + APEX_ML_EXIT vs 100% V5!
console.log('\n=== YEAR-BY-YEAR `4.5Y` BREAKDOWN (`$10k` START, `2021 / 2022 / 2023 / 2024 / H1_25`) ===');
const phys0 = runLongBook(BL[0][1], 0), phys20 = runLongBook(BL[0][1], 20);
const apx0 = runLongBook(BL[4][1], 0), apx20 = runLongBook(BL[4][1], 20);
for (const [nm, rs] of [
  ['100% V5 (solo)', v5RetLong],
  ['50/50 V5 + PHYS_10S(SL8) G0', mix(0.5, v5RetLong, phys0.dRet)],
  ['50/50 V5 + PHYS_10S(SL8) G20', mix(0.5, v5RetLong, phys20.dRet)],
  ['50/50 V5 + APEX_ML_EXIT G0', mix(0.5, v5RetLong, apx0.dRet)],
  ['50/50 V5 + APEX_ML_EXIT G20', mix(0.5, v5RetLong, apx20.dRet)],
  ['80/20 V5 + APEX_ML_EXIT G20', mix(0.8, v5RetLong, apx20.dRet)],
  ['100%V5 + 100%APEX_ML [OVLY] G20', v5RetLong.map((v, i) => v + apx20.dRet[i])]
]) {
  const byY = new Map();
  for (const [i, d] of longDays.entries()) { const y = d.slice(0, 4); if (!byY.has(y)) byY.set(y, 1); byY.set(y, byY.get(y) * (1 + Math.max(-0.99, rs[i]))); }
  const yStr = [...byY.entries()].sort().map(([y, m]) => `${y}:${((m - 1) * 100) >= 0 ? '+' : ''}${((m - 1) * 100).toFixed(1)}%`).join(' | ');
  console.log(`  ${nm.padEnd(32)}: ${yStr}`);
}
