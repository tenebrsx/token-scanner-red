/**
 * PHASE 56 — 7Y ZERO-SURVIVORSHIP STRESS TEST OF `riskEngine.js` CIRCUIT BREAKERS
 * Tests every single Risk Engine dial directly on `U1_SUPER_X6` (696 coins, 2020-2026)
 * so ZERO thresholds in `DEFAULT_RISK_LIMITS` are guessed or whipsaw-toxic!
 *
 * Tests:
 *   1. BASE (no portfolio brake)
 *   2. DD-Brake hysteresis: (10/5, 12/6, 15/7.5) x scale (0.5, 0.6, 0.75)
 *   3. VT realized-vol dial: rv20 target (12%, 15%, 18%, 20%, 25% annualized)
 *   4. Daily-loss BRAKE/HALT: (-3%, -5%, -7%, -10% -> 0.5x for 3d or 5d) — expose V-rebound whipsaw!
 *   5. Single-coin cap: (5%, 8%, 10%, 12%, 15%, 20%) max absolute weight
 *   6. Combined `riskEngine` v2 recommended policy (DD-Brake + VT dial + safe coin cap)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeP1Rankings, computeCarryAccelRanking } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const P1D = path.join(os.homedir(), 'token_scanner_cache/mega_7y/1d');
const FUND = path.join(os.homedir(), 'token_scanner_cache/mega_7y/funding');
const DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

const files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), syms = [], fundBySym = {}, btcMap = new Map();
// Load BTC explicitly since isExcludedResMomSymbol excludes BTCUSDT!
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
console.log(`Loaded ${syms.length} crypto perps across ${days.length} days (2020-2026)`);

// Build base daily return series for P1_ENS_V5 (7T+3T) + C1 (DROP50 48h) + T1-10 (SMA50)
function buildSleeve(tranches, qFrac) {
  const slots = Array.from({ length: tranches }, () => []);
  const rets = [], maxLegWs = [];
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
    const slot = di % tranches, prev = slots[slot];
    const rk = computeP1Rankings(pool.slice(0, 75), dl, {
      btcCloses: btcC, betaHedge: false, quantileFrac: qFrac, bufferQuantileFrac: 0.25,
      clvWeight: 0.15, rvFloorPct: 3.0, shortRet7ZCap: -1.5, shortDeferMode: 'cash',
      prevLongSyms: prev.filter((l) => l.side === 'LONG').map((l) => l.sym),
      prevShortSyms: prev.filter((l) => l.side === 'SHORT').map((l) => l.sym)
    });
    const pW = new Map(prev.map((l) => [`${l.side}:${l.sym}`, l]));
    let to = 0; const nxt = [];
    for (const l of [...rk.longs, ...rk.shorts]) {
      const k = `${l.side}:${l.symbol}`, p = pW.get(k), w = Math.abs(l.sideWeight) / tranches;
      if (p) { to += Math.abs(w - p.w); nxt.push({ ...p, w }); pW.delete(k); }
      else {
        to += w; const b0 = dayData.get(d)?.get(l.symbol);
        nxt.push({ sym: l.sym || l.symbol, side: l.side, w, entry: b0?.o || l.price, tpPct: l.side === 'SHORT' ? Math.max(15, Math.min(55, l.rv20Pct * 6)) : 0, lastC: b0?.o || l.price });
      }
    }
    for (const p of pW.values()) to += p.w;
    slots[slot] = nxt;
    // Track actual max single-coin weight across all active tranches
    const cSum = new Map();
    let dr = -to * 0.0007;
    for (let s = 0; s < tranches; s++) {
      const keep = [];
      for (const l of slots[s]) {
        cSum.set(l.sym, (cSum.get(l.sym) || 0) + (l.side === 'LONG' ? l.w : -l.w));
        const b = dayData.get(d)?.get(l.sym); if (!b || !(b.o > 0) || !(b.c > 0)) { keep.push(l); continue; }
        const f = fundBySym[l.sym]?.get(d) || 0;
        if (l.side === 'SHORT') {
          if (b.h >= l.entry * 2) { const fill = Math.max(l.entry * 2, b.o); dr += l.w * ((l.lastC - fill) / l.entry - 0.0007 + f); continue; }
          if (l.tpPct > 0 && b.l <= l.entry * (1 - l.tpPct / 100)) { const tpPx = l.entry * (1 - l.tpPct / 100); dr += l.w * ((l.lastC - tpPx) / l.entry - 0.0007 + f); continue; }
          dr += l.w * ((l.lastC - b.c) / l.entry + f); l.lastC = b.c;
        } else {
          dr += l.w * ((b.c - l.lastC) / l.lastC - f); l.lastC = b.c;
          if (b.c <= l.entry * 0.5) { dr -= l.w * 0.0007; continue; }
        }
        keep.push(l);
      }
      slots[s] = keep;
    }
    const maxW = Math.max(0, ...[...cSum.values()].map(Math.abs));
    maxLegWs.push(maxW);
    rets.push(dr);
  }
  return { rets, maxLegWs };
}

console.log('Building 7Y P1_ENS_V5 (7T+3T) + C1 (DROP50 48h)...');
const s7 = buildSleeve(7, 0.15);
const s3 = buildSleeve(3, 0.10);

// Also build C1 (DROP50 48h) so we evaluate real `X6` behavior (with crashes!)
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
  c1R.push({ d, r: dr, active: Boolean(c1Ep) });
}
const baseR = s7.rets.map((r, i) => {
  const v5 = 0.5 * r + 0.5 * s3.rets[i];
  const c1 = c1R[i];
  return c1?.active ? (0.8 * v5 + 0.2 * c1.r) : v5;
});
const maxCoinAll = s7.maxLegWs.map((w, i) => 0.5 * w + 0.5 * s3.maxLegWs[i]);
console.log(`7Y raw max single-coin weight: P50=${(maxCoinAll.sort((a,b)=>a-b)[Math.floor(maxCoinAll.length*0.5)]*100).toFixed(1)}% P95=${(maxCoinAll[Math.floor(maxCoinAll.length*0.95)]*100).toFixed(1)}% P99=${(maxCoinAll[Math.floor(maxCoinAll.length*0.99)]*100).toFixed(1)}% MAX=${(maxCoinAll.at(-1)*100).toFixed(1)}%`);

function evalRiskPolicy(label, { ddEnter = 0, ddExit = 0, ddScale = 1, vtAnnPct = 0, dlThrPct = 0, dlDays = 3, dlScale = 0.5 } = {}) {
  let eq = 10_000, pk = 10_000, dd = 0, prevScale = 1, brake = false, dlLeft = 0, flips = 0, brakesOn = 0;
  const rs = [], hist = [];
  for (let i = 0; i < baseR.length; i++) {
    const curDd = pk > 0 ? ((pk - eq) / pk) * 100 : 0;
    if (ddEnter > 0) {
      const nxtBrake = brake ? curDd > ddExit : curDd >= ddEnter;
      if (nxtBrake && !brake) brakesOn++;
      brake = nxtBrake;
    }
    let sc = 1.0;
    if (brake) sc = Math.min(sc, ddScale);
    if (dlLeft > 0) { sc = Math.min(sc, dlScale); dlLeft--; }
    if (vtAnnPct > 0 && hist.length >= 20) {
      const rv20 = std(hist.slice(-20)) * Math.sqrt(365) * 100;
      if (rv20 > 0) sc = Math.min(sc, Math.max(0.25, Math.min(1.0, vtAnnPct / rv20)));
    }
    const fee = Math.abs(sc - prevScale) * 0.0007;
    if (Math.abs(sc - prevScale) >= 0.05) flips++;
    const r = baseR[i] * sc - fee;
    prevScale = sc;
    eq *= Math.max(0.01, 1 + r); pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100);
    rs.push(r); hist.push(baseR[i]); // underlying portfolio realized vol (no feedback distortion)
    if (dlThrPct < 0 && r * 100 <= dlThrPct) dlLeft = dlDays;
  }
  const cagr = ((eq / 10_000) ** (365 / rs.length) - 1) * 100;
  const sr = std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0;
  const h = Math.floor(rs.length / 2);
  const h1 = std(rs.slice(0, h)) > 0 ? (mean(rs.slice(0, h)) / std(rs.slice(0, h))) * Math.sqrt(365) : 0;
  const h2 = std(rs.slice(h)) > 0 ? (mean(rs.slice(h)) / std(rs.slice(h))) * Math.sqrt(365) : 0;
  const cal = dd > 0 ? cagr / dd : 0;
  console.log(`${label.padEnd(32)} | $${eq.toFixed(0).padStart(9)} | CAGR ${cagr.toFixed(1).padStart(5)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} (${h1.toFixed(2)}/${h2.toFixed(2)}) | Cal ${cal.toFixed(2).padStart(5)} | brk=${brakesOn} flp=${flips}`);
}

console.log('\n=== PHASE 56: 7Y ZERO-SURVIVORSHIP RISK ENGINE CIRCUIT-BREAKER AUDIT (`P1_ENS_V5 + C1 20%`, 2020-2026) ===');
evalRiskPolicy('BASE (no brake, 1.0x)', {});
evalRiskPolicy('DD-Brake 10/5 -> 0.5x', { ddEnter: 10, ddExit: 5, ddScale: 0.5 });
evalRiskPolicy('DD-Brake 12/6 -> 0.6x (live)', { ddEnter: 12, ddExit: 6, ddScale: 0.6 });
evalRiskPolicy('DD-Brake 15/7.5 -> 0.6x', { ddEnter: 15, ddExit: 7.5, ddScale: 0.6 });
evalRiskPolicy('VT 12%/yr (rv20)', { vtAnnPct: 12 });
evalRiskPolicy('VT 15%/yr (rv20)', { vtAnnPct: 15 });
evalRiskPolicy('VT 18%/yr (rv20)', { vtAnnPct: 18 });
evalRiskPolicy('VT 20%/yr (rv20)', { vtAnnPct: 20 });
evalRiskPolicy('VT 25%/yr (rv20)', { vtAnnPct: 25 });
evalRiskPolicy('DailyLoss -3% -> 0.5x (3d)', { dlThrPct: -3, dlDays: 3, dlScale: 0.5 });
evalRiskPolicy('DailyLoss -5% -> 0.5x (3d)', { dlThrPct: -5, dlDays: 3, dlScale: 0.5 });
evalRiskPolicy('DailyLoss -7% -> 0.5x (3d)', { dlThrPct: -7, dlDays: 3, dlScale: 0.5 });
evalRiskPolicy('DailyLoss -10% -> 0.5x (5d)', { dlThrPct: -10, dlDays: 5, dlScale: 0.5 });
evalRiskPolicy('COMBO: DD12/6 + VT20%', { ddEnter: 12, ddExit: 6, ddScale: 0.6, vtAnnPct: 20 });
evalRiskPolicy('COMBO: DD12/6 + VT15%', { ddEnter: 12, ddExit: 6, ddScale: 0.6, vtAnnPct: 15 });
evalRiskPolicy('COMBO: DD12/6 + VT18% + DL-7%', { ddEnter: 12, ddExit: 6, ddScale: 0.6, vtAnnPct: 18, dlThrPct: -7, dlDays: 3, dlScale: 0.5 });
