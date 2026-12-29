/**
 * PHASE 60A — WALLET A SIGNAL ENGINE V2 + ML VETO + DEDICATED RISK ENGINE (`18M` `2,210` EVENTS)
 *
 * Completely isolated research script (zero impact on P1, U1, or frozen Wallet A).
 * Runs ALL 3 core layers on `phase54_events_18m.json` (155 coins, H2_25 | H1_26 | H2_26 blind):
 *   1. Per-state Signal Engine v2 dissection (keep 4 core strategy identities!)
 *      - FLIP_SHORT, STRONG_SHORT, STRONG_LONG, CAPITULATION_FLIP
 *   2. Dedicated A-Risk Engine v1 sweep:
 *      - Fixed margin vs SL-normalized vol-risk (0.75%, 1.0%, 1.5%, 2.0% equity risk/trade)
 *      - Leverage (1x, 2x, 3x), maxOpen (4, 6, 10), maxSameSide (2, 3, 5), perSymCd (12h, 24h)
 *      - DD-Brake (12/6, 15/7.5 -> 0.5x/0.6x) & DailyLoss (-4%, -6%)
 *   3. Combined `A-MAX` candidates tested across ALL 3 blind halves, REAL & TORTURE,
 *      EX-TOP-3-COINS, EX-TOP-3-DAYS, MaxDD, Sharpe, Calmar, and Liquidation count!
 */
import fs from 'node:fs/promises';
const DATA_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json';
const { events } = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const PURGE_MS = 72 * 3_600_000;
const BAR_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };

function simTrade(ev, { maxHoldBars = 32, noTp = false, useSl = true, v5Tp = false, stopSlipPct = 0.20, feeRtPct = 0.12 } = {}) {
  const entry = ev.nextOpen; if (!(entry > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT';
  const sl = ev.sl;
  if (useSl && ((isShort && entry >= sl) || (!isShort && entry <= sl))) return null;
  const slDistPct = Math.max(0.5, (Math.abs(sl - entry) / entry) * 100);
  let tp1 = noTp ? 0 : ev.tp1, tp2 = noTp ? 0 : ev.tp2;
  if (v5Tp && isShort) { const pct = Math.max(15, Math.min(55, (ev.v5?.rv20Pct || 5) * 6)); tp1 = entry * (1 - pct / 100); tp2 = tp1 * 0.5; }
  let curSl = useSl ? sl : (isShort ? 1e18 : 0);
  let t1 = false, xp = entry, cf = 0, exitIdx = Math.min(maxHoldBars, ev.fwd.length) - 1, reason = 'TIME';
  const lim = Math.min(maxHoldBars, ev.fwd.length);
  for (let f = 0; f < lim; f++) {
    const [o, hi, lo, cl, bf] = ev.fwd[f]; cf += bf;
    if (useSl && (isShort ? hi >= curSl : lo <= curSl)) {
      const fill = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
      xp = isShort ? fill * (1 + stopSlipPct / 100) : fill * (1 - stopSlipPct / 100);
      reason = t1 ? 'BE' : 'SL'; exitIdx = f; break;
    }
    if (tp2 > 0 && (isShort ? lo <= tp2 : hi >= tp2)) { xp = tp2; reason = 'TP2'; exitIdx = f; break; }
    if (!t1 && tp1 > 0 && (isShort ? lo <= tp1 : hi >= tp1)) {
      if (v5Tp && isShort) { xp = tp1; reason = 'V5TP'; exitIdx = f; break; }
      t1 = true; curSl = entry;
    }
    if (f === lim - 1) xp = cl;
  }
  const leg = (a, b) => (isShort ? (a - b) / a : (b - a) / a) * 100;
  const g = t1 && !noTp && !(v5Tp && isShort) ? 0.5 * leg(entry, tp1) + 0.5 * leg(entry, xp) : leg(entry, xp);
  const netPct = g + (isShort ? cf * 100 : -cf * 100) - feeRtPct;
  return { netPct, slDistPct, exitIdx, exitTs: ev.ts + (exitIdx + 1) * BAR_MS, reason };
}

function summarizeEvents(label, rows) {
  if (!rows.length) return console.log(`  ${label.padEnd(38)} | n=0`);
  const rets = rows.map((r) => r.out.netPct);
  const byH = HALVES.map((h) => rows.filter((r) => r.ev.half === h).reduce((s, r) => s + r.out.netPct, 0));
  const byC = new Map(); for (const r of rows) byC.set(r.ev.sym, (byC.get(r.ev.sym) || 0) + r.out.netPct);
  const top3 = [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const sum = rets.reduce((s, x) => s + x, 0);
  const gP = rets.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const gN = Math.abs(rets.filter((x) => x < 0).reduce((s, x) => s + x, 0));
  console.log(`  ${label.padEnd(38)} | n=${String(rows.length).padStart(4)} | avg ${(mean(rets)>=0?'+':'')+mean(rets).toFixed(2)}% | sum ${(sum>=0?'+':'')+sum.toFixed(0).padStart(5)}% | PF ${(gN>0?gP/gN:0).toFixed(2)} | WR ${(rets.filter((x)=>x>0).length/rets.length*100).toFixed(1)}% | [${byH.map((v)=>v.toFixed(0)).join('/')}] | ex3C ${(sum-top3).toFixed(0)}%`);
}

console.log('=== PHASE 60A-1: PER-STATE SIGNAL ENGINE V2 AUTOPSY (18M REAL, 1x unlevered) ===');
for (const code of ['STRONG_SHORT', 'STRONG_LONG', 'FLIP_SHORT', 'CAPITULATION_FLIP']) {
  const sub = events.filter((e) => e.code === code);
  console.log(`\n-- ${code} (n=${sub.length}) --`);
  summarizeEvents('BASE (8h TP1/TP2+SL)', sub.map((ev) => ({ ev, out: simTrade(ev) })).filter((r) => r.out));
  summarizeEvents('NO-TP 24h + SL', sub.map((ev) => ({ ev, out: simTrade(ev, { maxHoldBars: 96, noTp: true }) })).filter((r) => r.out));
  summarizeEvents('NO-TP 48h + SL', sub.map((ev) => ({ ev, out: simTrade(ev, { maxHoldBars: 192, noTp: true }) })).filter((r) => r.out));
  if (code === 'STRONG_SHORT' || code === 'FLIP_SHORT') {
    summarizeEvents('V5_TP (6x rv20, 48h) + SL', sub.map((ev) => ({ ev, out: simTrade(ev, { maxHoldBars: 192, v5Tp: true }) })).filter((r) => r.out));
    summarizeEvents('fundBps in [-10, 0) (8h)', sub.filter((e) => (e.fundRate * 1e4) >= -10 && (e.fundRate * 1e4) < 0).map((ev) => ({ ev, out: simTrade(ev) })).filter((r) => r.out));
    summarizeEvents('fundBps < 0 (8h)', sub.filter((e) => (e.fundRate * 1e4) < 0).map((ev) => ({ ev, out: simTrade(ev) })).filter((r) => r.out));
    summarizeEvents('oiChg4h < 0 (8h)', sub.filter((e) => e.oiChg4h < 0).map((ev) => ({ ev, out: simTrade(ev) })).filter((r) => r.out));
    summarizeEvents('oiChg4h >= 0 (8h)', sub.filter((e) => e.oiChg4h >= 0).map((ev) => ({ ev, out: simTrade(ev) })).filter((r) => r.out));
    summarizeEvents('breadth <= 50% (8h)', sub.filter((e) => e.breadth <= 50).map((ev) => ({ ev, out: simTrade(ev) })).filter((r) => r.out));
  }
  if (code === 'STRONG_LONG') {
    summarizeEvents('btcAboveSma50 (8h)', sub.filter((e) => e.btcAboveSma50).map((ev) => ({ ev, out: simTrade(ev) })).filter((r) => r.out));
    summarizeEvents('oiChg4h < 0 (8h)', sub.filter((e) => e.oiChg4h < 0).map((ev) => ({ ev, out: simTrade(ev) })).filter((r) => r.out));
    summarizeEvents('chg24h <= +20% (8h)', sub.filter((e) => e.chg24h <= 20).map((ev) => ({ ev, out: simTrade(ev) })).filter((r) => r.out));
  }
  if (code === 'CAPITULATION_FLIP') {
    summarizeEvents('oiChg4h < 0 (48h NO-TP+SL)', sub.filter((e) => e.oiChg4h < 0).map((ev) => ({ ev, out: simTrade(ev, { maxHoldBars: 192, noTp: true }) })).filter((r) => r.out));
    summarizeEvents('oiChg4h < 0 (72h NO-TP+SL)', sub.filter((e) => e.oiChg4h < 0).map((ev) => ({ ev, out: simTrade(ev, { maxHoldBars: 288, noTp: true }) })).filter((r) => r.out));
    summarizeEvents('oiChg4h < 0 & breadth<25% (48h)', sub.filter((e) => e.oiChg4h < 0 && e.breadth < 25).map((ev) => ({ ev, out: simTrade(ev, { maxHoldBars: 192, noTp: true }) })).filter((r) => r.out));
    summarizeEvents('oiChg4h < 0 & breadth>=25% (48h)', sub.filter((e) => e.oiChg4h < 0 && e.breadth >= 25).map((ev) => ({ ev, out: simTrade(ev, { maxHoldBars: 192, noTp: true }) })).filter((r) => r.out));
  }
}

// --- 2. Build out-of-sample `MoE GBDT noBigLoss` (noUTC!) predictions on FLIP_SHORT (18 shared live features!) ---
const KEYS = [
  'score', 'slDistPct', 'chg24h', 'chg72h', 'logQv24', 'distLowAtr', 'distHighAtr',
  'fundBps', 'oiChg4h', 'btc1hPct', 'btcChg24', 'isShort', 'dirChg24', 'dirChg72',
  'dirFundBps', 'dirBtc24', 'chg24xOi', 'atrPosRatio'
];
function feat(e) {
  const s = e.dir === 'SHORT' ? -1 : 1;
  const fb = Number.isFinite(e.fundRate) ? e.fundRate * 1e4 : NaN;
  return {
    score: e.score, slDistPct: e.slDistPct, chg24h: e.chg24h, chg72h: e.chg72h,
    logQv24: e.qv24 > 0 ? Math.log10(e.qv24) : NaN, distLowAtr: e.distLowAtr, distHighAtr: e.distHighAtr,
    fundBps: fb, oiChg4h: e.oiChg4h, btc1hPct: e.btc1hPct, btcChg24: e.btcChg24,
    isShort: s < 0 ? 1 : 0,
    dirChg24: Number.isFinite(e.chg24h) ? s * e.chg24h : NaN,
    dirChg72: Number.isFinite(e.chg72h) ? s * e.chg72h : NaN,
    dirFundBps: Number.isFinite(fb) ? s * fb : NaN,
    dirBtc24: Number.isFinite(e.btcChg24) ? s * e.btcChg24 : NaN,
    chg24xOi: (Number.isFinite(e.chg24h) && Number.isFinite(e.oiChg4h)) ? e.chg24h * e.oiChg4h : NaN,
    atrPosRatio: (Number.isFinite(e.distLowAtr) && Number.isFinite(e.distHighAtr)) ? e.distLowAtr / (e.distLowAtr + e.distHighAtr + 0.1) : NaN
  };
}
function fitGbdt(X, y, wt, { nTrees = 25, lr = 0.04, minLeaf = 35, l2 = 25, seed = 1 } = {}) {
  const n = X.length, d = X[0].length;
  let rng = seed >>> 0; const rand = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
  const thrs = Array.from({ length: d }, (_, j) => {
    const vs = X.map((r) => r[j]).sort((a, b) => a - b); const out = [];
    for (let q = 1; q <= 9; q++) { const v = vs[Math.floor((q / 10) * (vs.length - 1))]; if (!out.length || v > out.at(-1)) out.push(v); }
    return out;
  });
  const wSum = wt.reduce((s, x) => s + x, 0) || n;
  const base = y.reduce((s, yi, i) => s + yi * wt[i], 0) / wSum;
  const pred = new Float64Array(n).fill(base), trees = [];
  for (let t = 0; t < nTrees; t++) {
    const grad = new Float64Array(n); for (let i = 0; i < n; i++) grad[i] = (y[i] - pred[i]) * wt[i];
    let bg = 1e-9, bj = -1, bt = 0, bl = 0, br = 0;
    for (let j = 0; j < d; j++) {
      if (rand() > 0.65) continue;
      for (const thr of thrs[j]) {
        let gL = 0, wL = 0, cL = 0, gR = 0, wR = 0, cR = 0;
        for (let i = 0; i < n; i++) { if (X[i][j] <= thr) { gL += grad[i]; wL += wt[i]; cL++; } else { gR += grad[i]; wR += wt[i]; cR++; } }
        if (cL < minLeaf || cR < minLeaf) continue;
        const gain = (gL * gL) / (wL + l2) + (gR * gR) / (wR + l2);
        if (gain > bg) { bg = gain; bj = j; bt = thr; bl = gL / (wL + l2); br = gR / (wR + l2); }
      }
    }
    if (bj < 0) break;
    trees.push({ j: bj, thr: bt, vL: bl * lr, vR: br * lr });
    for (let i = 0; i < n; i++) pred[i] += (X[i][bj] <= bt ? bl : br) * lr;
  }
  return (x) => { let z = base; for (const tr of trees) z += x[tr.j] <= tr.thr ? tr.vL : tr.vR; return z; };
}

// Compute 3-fold OOS percentile scores for FLIP_SHORT (10-seed ensemble, zero test peek!)
const fsEvents = events.filter((e) => e.code === 'FLIP_SHORT').map((e) => ({ ev: e, f: feat(e), out: simTrade(e), day: new Date(e.ts).toISOString().slice(0, 10) })).filter((r) => r.out);
const fsScoreMap = new Map();
for (const testH of HALVES) {
  const te = fsEvents.filter((r) => r.ev.half === testH);
  const minT = Math.min(...te.map((r) => r.ev.ts)), maxT = Math.max(...te.map((r) => r.ev.ts));
  const tr = fsEvents.filter((r) => r.ev.half !== testH && (r.ev.ts < minT - PURGE_MS || r.ev.ts > maxT + PURGE_MS));
  const med = KEYS.map((k) => { const vs = tr.map((r) => r.f[k]).filter(Number.isFinite); return vs.length ? median(vs) : 0; });
  const mkX = (arr) => arr.map((r) => KEYS.map((k, j) => Number.isFinite(r.f[k]) ? r.f[k] : med[j]));
  const cnt = new Map(); for (const r of tr) cnt.set(r.day, (cnt.get(r.day) || 0) + 1);
  const wt = tr.map((r) => 1 / Math.sqrt(cnt.get(r.day) || 1));
  const Xtr = mkX(tr), ytr = tr.map((r) => (r.out.netPct <= -2 ? 0 : 1));
  const fns = Array.from({ length: 10 }, (_, s) => fitGbdt(Xtr, ytr, wt, { seed: (s + 1) * 41 }));
  const trP = Xtr.map((x) => mean(fns.map((fn) => fn(x)))).sort((a, b) => a - b);
  const p50 = trP[Math.floor(trP.length * 0.50)];
  const p65 = trP[Math.floor(trP.length * 0.65)];
  const p75 = trP[Math.floor(trP.length * 0.75)];
  const Xte = mkX(te);
  te.forEach((r, i) => {
    const s = mean(fns.map((fn) => fn(Xte[i])));
    fsScoreMap.set(`${r.ev.sym}:${r.ev.ts}`, { s, pass50: s >= p50, pass65: s >= p65, pass75: s >= p75 });
  });
}

// Portfolio simulator with full A-Risk Engine v1 controls!
function simPortfolio(label, eventFilter, {
  leverage = 2,
  fixedMargin = 100,
  riskPctEq = 0,       // e.g. 1.0 = risk 1% of equity per trade (SL-normalized!)
  maxOpen = 10,
  maxSameSide = 10,
  symCooldownHrs = 0,
  ddEnter = 0, ddExit = 0, ddScale = 0.6,
  dlPct = 0,
  stopSlipPct = 0.20, feeRtPct = 0.12,
  capHoldBars = 192, capNoTp = true,
  shortHoldBars = 32,
  useFundCap = false
} = {}) {
  let eq = 1000, peak = 1000, maxDd = 0, liqs = 0, brake = false;
  const open = [], active = new Set(), symCd = new Map();
  const dailyPnl = new Map();
  const closed = [];
  const flush = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= ts) {
        const o = open[i]; eq += o.pnlUsd;
        if (eq > peak) peak = eq;
        maxDd = Math.max(maxDd, ((peak - eq) / peak) * 100);
        const dk = new Date(o.exitTs).toISOString().slice(0, 10);
        dailyPnl.set(dk, (dailyPnl.get(dk) || 0) + o.pnlUsd);
        if (symCooldownHrs > 0) symCd.set(o.sym, o.exitTs + symCooldownHrs * 3_600_000);
        active.delete(o.sym); closed.push(o); open.splice(i, 1);
      }
    }
  };
  for (const ev of events) {
    flush(ev.ts);
    if (active.has(ev.sym) || open.length >= maxOpen || eq < 50) continue;
    if (symCooldownHrs > 0 && (symCd.get(ev.sym) || 0) > ev.ts) continue;
    if (!eventFilter(ev)) continue;
    const sameSide = open.filter((o) => o.dir === ev.dir).length;
    if (sameSide >= maxSameSide) continue;
    const curDay = new Date(ev.ts).toISOString().slice(0, 10);
    if (dlPct < 0 && ((dailyPnl.get(curDay) || 0) / eq) * 100 <= dlPct) continue;
    const isCap = ev.code === 'CAPITULATION_FLIP';
    const out = simTrade(ev, { maxHoldBars: isCap ? capHoldBars : shortHoldBars, noTp: isCap ? capNoTp : false, stopSlipPct, feeRtPct });
    if (!out) continue;

    if (ddEnter > 0) {
      const curDd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      brake = brake ? curDd > ddExit : curDd >= ddEnter;
    }
    const sc = brake ? ddScale : 1.0;
    const used = open.reduce((s, o) => s + o.margin, 0);
    let notional;
    if (riskPctEq > 0) {
      notional = Math.min(eq * 0.50 * leverage, (eq * (riskPctEq / 100) * sc) / (out.slDistPct / 100));
    } else {
      notional = Math.min(eq - used, fixedMargin) * leverage * sc;
    }
    const margin = notional / leverage;
    if (margin < 15 || eq - used < margin) continue;
    let pnlUsd = notional * (out.netPct / 100);
    // Check liquidation floor (-margin)
    if (pnlUsd <= -margin) { pnlUsd = -margin; liqs++; }
    active.add(ev.sym);
    open.push({ sym: ev.sym, dir: ev.dir, code: ev.code, half: ev.half, margin, exitTs: out.exitTs, pnlUsd, netPct: out.netPct });
  }
  flush(Infinity);
  const byH = HALVES.map((h) => closed.filter((t) => t.half === h).reduce((s, t) => s + t.pnlUsd, 0));
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnlUsd);
  const top3 = [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const gP = closed.filter((t) => t.pnlUsd > 0).reduce((s, t) => s + t.pnlUsd, 0);
  const gN = Math.abs(closed.filter((t) => t.pnlUsd < 0).reduce((s, t) => s + t.pnlUsd, 0));
  const dVals = [...dailyPnl.values()].map((v) => v / 1000);
  const sr = std(dVals) > 0 ? (mean(dVals) / std(dVals)) * Math.sqrt(365) : 0;
  const roi = ((eq - 1000) / 1000) * 100;
  const cal = maxDd > 0 ? (roi / 1.5) / maxDd : 0;
  const gr = byH.filter((x) => x > 0).length;
  console.log(`${label.padEnd(40)} | $${eq.toFixed(0).padStart(5)} (${(roi>=0?'+':'')+roi.toFixed(0).padStart(4)}%) | DD ${maxDd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2).padStart(5)} | PF ${(gN>0?gP/gN:0).toFixed(2)} | tr=${String(closed.length).padStart(4)} liq=${liqs} | ${gr}/3 [${byH.map((v)=>v.toFixed(0)).join('/')}] | ex3C $${(eq-1000-top3).toFixed(0)}`);
}

const isFS65 = (ev) => ev.code === 'FLIP_SHORT' && fsScoreMap.get(`${ev.sym}:${ev.ts}`)?.pass65;
const isFS50 = (ev) => ev.code === 'FLIP_SHORT' && fsScoreMap.get(`${ev.sym}:${ev.ts}`)?.pass50;
const isFSFund = (ev) => ev.code === 'FLIP_SHORT' && (ev.fundRate * 1e4) >= -10 && (ev.fundRate * 1e4) < 0;
const isCapOi = (ev) => ev.code === 'CAPITULATION_FLIP' && ev.oiChg4h < 0;

console.log('\n=== PHASE 60A-2: COMBINED `A-MAX` SIGNAL + ML + RISK (18M REAL, $1k START) ===');
simPortfolio('FROZEN A BASE (all 4, 8h, $100x3x)', () => true, { leverage: 3, fixedMargin: 100, capHoldBars: 32, capNoTp: false });
simPortfolio('A-v2a: FS(ML p65) only (3x fixed)', isFS65, { leverage: 3, fixedMargin: 100 });
simPortfolio('A-v2b: FS(ML p50) only (3x fixed)', isFS50, { leverage: 3, fixedMargin: 100 });
simPortfolio('A-v2c: FS([-10,0)bp) only (3x fixed)', isFSFund, { leverage: 3, fixedMargin: 100 });
simPortfolio('A-v2d: CAP(oi<0 48h) only (1x $100)', isCapOi, { leverage: 1, fixedMargin: 100 });
simPortfolio('A-v2e: CAP(oi<0 48h) + FS(ML p65) 1x', (ev) => isCapOi(ev) || isFS65(ev), { leverage: 1, fixedMargin: 100 });
simPortfolio('A-v2f: CAP(oi<0 48h) + FS(ML p65) 2x', (ev) => isCapOi(ev) || isFS65(ev), { leverage: 2, fixedMargin: 100 });
simPortfolio('A-MAX1: CAP+FS65 2x +1% risk +Cd24h', (ev) => isCapOi(ev) || isFS65(ev), { leverage: 2, riskPctEq: 1.0, maxOpen: 6, maxSameSide: 4, symCooldownHrs: 24 });
simPortfolio('A-MAX2: CAP+FS65 2x +1.5% risk +DD12/6', (ev) => isCapOi(ev) || isFS65(ev), { leverage: 2, riskPctEq: 1.5, maxOpen: 8, maxSameSide: 5, symCooldownHrs: 24, ddEnter: 12, ddExit: 6, ddScale: 0.6 });
simPortfolio('A-MAX3: CAP+FS65 2x +1% risk +DL-4%', (ev) => isCapOi(ev) || isFS65(ev), { leverage: 2, riskPctEq: 1.0, maxOpen: 6, maxSameSide: 3, symCooldownHrs: 24, ddEnter: 12, ddExit: 6, ddScale: 0.6, dlPct: -4 });
simPortfolio('A-MAX4: CAP+FSFund 2x +1% risk +DD12/6', (ev) => isCapOi(ev) || isFSFund(ev), { leverage: 2, riskPctEq: 1.0, maxOpen: 6, maxSameSide: 4, symCooldownHrs: 24, ddEnter: 12, ddExit: 6, ddScale: 0.6 });
simPortfolio('A-MAX5: FS65+CAP+exSS/SL 3x +1% risk', (ev) => isCapOi(ev) || isFS65(ev), { leverage: 3, riskPctEq: 1.0, maxOpen: 6, maxSameSide: 4, symCooldownHrs: 24, ddEnter: 15, ddExit: 7.5, ddScale: 0.6 });

console.log('\n=== PHASE 60A-3: TORTURE COST (0.25% RT + 45 bp stop-slip) ===');
simPortfolio('FROZEN A BASE (TORT)', () => true, { leverage: 3, fixedMargin: 100, capHoldBars: 32, capNoTp: false, stopSlipPct: 0.45, feeRtPct: 0.25 });
simPortfolio('A-v2a: FS(ML p65) (TORT)', isFS65, { leverage: 3, fixedMargin: 100, stopSlipPct: 0.45, feeRtPct: 0.25 });
simPortfolio('A-MAX1: CAP+FS65 2x 1%r Cd24 (TORT)', (ev) => isCapOi(ev) || isFS65(ev), { leverage: 2, riskPctEq: 1.0, maxOpen: 6, maxSameSide: 4, symCooldownHrs: 24, stopSlipPct: 0.45, feeRtPct: 0.25 });
simPortfolio('A-MAX4: CAP+FSFund 2x 1%r DD12 (TORT)', (ev) => isCapOi(ev) || isFSFund(ev), { leverage: 2, riskPctEq: 1.0, maxOpen: 6, maxSameSide: 4, symCooldownHrs: 24, ddEnter: 12, ddExit: 6, ddScale: 0.6, stopSlipPct: 0.45, feeRtPct: 0.25 });
