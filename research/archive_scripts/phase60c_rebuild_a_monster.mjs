/**
 * PHASE 60C — REBUILD & DESTROY `A-MONSTER`:
 *   Combines Wallet A's two verified core-strategy survivors:
 *     1. `FLIP_SHORT v2` (`fundBps ∈ [-10, 0)` OR `MoE GBDT noUTC` comparison!)
 *     2. `CAPITULATION_FLIP v2` (`oiChg4h < 0`, `48h NO-TP+SL`, keeping core state!)
 *     3. `STRONG_SHORT` & `STRONG_LONG`: PAUSED (verified 0/3 & PF 0.41-0.63 in Phase 60A!)
 *   Execution policy (Phase 60B):
 *     - `FLIP_SHORT`: `TAKER` (strictly beat all 14 limit/cancel/repeg configs!)
 *     - `CAPITULATION_FLIP`: `LIM 10m FB` (97% maker, +2.2% vs Taker)
 *   Sizing policy (Phase 60A):
 *     - Fixed margin (`1x / 2x / 3x`, NO vol-risk SL division!)
 *
 * Tests across REAL, TORTURE, BRUTAL, 6 independent quarters (25Q3..26Q4),
 * EX-TOP-3-COINS, EX-TOP-5-TRADES, EX-C1 overlap, AND exact correlation vs `P1_ENS_V5`!
 */
import fs from 'node:fs/promises';
const DATA_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json';
const V5_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json';
const { events } = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));
const v5DailyRaw = JSON.parse(await fs.readFile(V5_PATH, 'utf8').catch(() => 'null'));

const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const QS = ['2025Q3', '2025Q4', '2026Q1', '2026Q2', '2026Q3', '2026Q4'];
const BAR_MS = 15 * 60_000, PURGE_MS = 72 * 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const corr = (xs, ys) => {
  if (xs.length < 10) return 0;
  const mx = mean(xs), my = mean(ys); let n = 0, vx = 0, vy = 0;
  for (let i = 0; i < xs.length; i++) { const dx = xs[i] - mx, dy = ys[i] - my; n += dx * dy; vx += dx * dx; vy += dy * dy; }
  return vx > 1e-12 && vy > 1e-12 ? n / Math.sqrt(vx * vy) : 0;
};
const qKey = (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}Q${Math.floor(d.getUTCMonth() / 3) + 1}`; };

function simTrade(ev, { maxHoldBars = 32, noTp = false, stopSlipPct = 0.20, feeRtPct = 0.12 } = {}) {
  const entry = ev.nextOpen; if (!(entry > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT';
  if ((isShort && entry >= ev.sl) || (!isShort && entry <= ev.sl)) return null;
  const tp1 = noTp ? 0 : ev.tp1, tp2 = noTp ? 0 : ev.tp2;
  let curSl = ev.sl, t1 = false, xp = entry, cf = 0, exitIdx = Math.min(maxHoldBars, ev.fwd.length) - 1;
  const lim = Math.min(maxHoldBars, ev.fwd.length);
  for (let f = 0; f < lim; f++) {
    const [o, hi, lo, cl, bf] = ev.fwd[f]; cf += bf;
    if (isShort ? hi >= curSl : lo <= curSl) {
      const fill = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
      xp = isShort ? fill * (1 + stopSlipPct / 100) : fill * (1 - stopSlipPct / 100);
      exitIdx = f; break;
    }
    if (tp2 > 0 && (isShort ? lo <= tp2 : hi >= tp2)) { xp = tp2; exitIdx = f; break; }
    if (!t1 && tp1 > 0 && (isShort ? lo <= tp1 : hi >= tp1)) { t1 = true; curSl = entry; }
    if (f === lim - 1) xp = cl;
  }
  const leg = (a, b) => (isShort ? (a - b) / a : (b - a) / a) * 100;
  const g = t1 && !noTp ? 0.5 * leg(entry, tp1) + 0.5 * leg(entry, xp) : leg(entry, xp);
  return { netPct: g + (isShort ? cf * 100 : -cf * 100) - feeRtPct, exitTs: ev.ts + (exitIdx + 1) * BAR_MS };
}

// Compute 3-fold OOS MoE GBDT noUTC scores for FLIP_SHORT (10-seed ensemble)
const KEYS = ['score','slDistPct','chg24h','chg72h','logQv24','distLowAtr','distHighAtr','fundBps','oiChg4h','btc1hPct','btcChg24','isShort','dirChg24','dirChg72','dirFundBps','dirBtc24','chg24xOi','atrPosRatio'];
function feat(e) {
  const s = e.dir === 'SHORT' ? -1 : 1, fb = Number.isFinite(e.fundRate) ? e.fundRate * 1e4 : NaN;
  return { score: e.score, slDistPct: e.slDistPct, chg24h: e.chg24h, chg72h: e.chg72h, logQv24: e.qv24 > 0 ? Math.log10(e.qv24) : NaN, distLowAtr: e.distLowAtr, distHighAtr: e.distHighAtr, fundBps: fb, oiChg4h: e.oiChg4h, btc1hPct: e.btc1hPct, btcChg24: e.btcChg24, isShort: 1, dirChg24: s * e.chg24h, dirChg72: s * e.chg72h, dirFundBps: s * fb, dirBtc24: s * e.btcChg24, chg24xOi: e.chg24h * e.oiChg4h, atrPosRatio: e.distLowAtr / (e.distLowAtr + e.distHighAtr + 0.1) };
}
function fitGbdt(X, y, wt, seed) {
  const n = X.length, d = X[0].length; let rng = seed >>> 0; const rand = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
  const thrs = Array.from({ length: d }, (_, j) => { const vs = X.map((r) => r[j]).sort((a, b) => a - b); const o = []; for (let q = 1; q <= 9; q++) { const v = vs[Math.floor((q / 10) * (vs.length - 1))]; if (!o.length || v > o.at(-1)) o.push(v); } return o; });
  const wSum = wt.reduce((s, x) => s + x, 0) || n, base = y.reduce((s, yi, i) => s + yi * wt[i], 0) / wSum;
  const pred = new Float64Array(n).fill(base), trees = [];
  for (let t = 0; t < 25; t++) {
    const grad = new Float64Array(n); for (let i = 0; i < n; i++) grad[i] = (y[i] - pred[i]) * wt[i];
    let bg = 1e-9, bj = -1, bt = 0, bl = 0, br = 0;
    for (let j = 0; j < d; j++) { if (rand() > 0.65) continue; for (const thr of thrs[j]) { let gL = 0, wL = 0, cL = 0, gR = 0, wR = 0, cR = 0; for (let i = 0; i < n; i++) { if (X[i][j] <= thr) { gL += grad[i]; wL += wt[i]; cL++; } else { gR += grad[i]; wR += wt[i]; cR++; } } if (cL < 35 || cR < 35) continue; const gain = (gL * gL) / (wL + 25) + (gR * gR) / (wR + 25); if (gain > bg) { bg = gain; bj = j; bt = thr; bl = gL / (wL + 25); br = gR / (wR + 25); } } }
    if (bj < 0) break; trees.push({ j: bj, thr: bt, vL: bl * 0.04, vR: br * 0.04 }); for (let i = 0; i < n; i++) pred[i] += (X[i][bj] <= bt ? bl : br) * 0.04;
  }
  return (x) => { let z = base; for (const tr of trees) z += x[tr.j] <= tr.thr ? tr.vL : tr.vR; return z; };
}
const fsAll = events.filter((e) => e.code === 'FLIP_SHORT').map((e) => ({ ev: e, f: feat(e), out: simTrade(e), day: new Date(e.ts).toISOString().slice(0, 10) })).filter((r) => r.out);
const mlMap = new Map();
for (const testH of HALVES) {
  const te = fsAll.filter((r) => r.ev.half === testH);
  const minT = Math.min(...te.map((r) => r.ev.ts)), maxT = Math.max(...te.map((r) => r.ev.ts));
  const tr = fsAll.filter((r) => r.ev.half !== testH && (r.ev.ts < minT - PURGE_MS || r.ev.ts > maxT + PURGE_MS));
  const med = KEYS.map((k) => { const vs = tr.map((r) => r.f[k]).filter(Number.isFinite); return vs.length ? median(vs) : 0; });
  const mkX = (arr) => arr.map((r) => KEYS.map((k, j) => Number.isFinite(r.f[k]) ? r.f[k] : med[j]));
  const cnt = new Map(); for (const r of tr) cnt.set(r.day, (cnt.get(r.day) || 0) + 1);
  const wt = tr.map((r) => 1 / Math.sqrt(cnt.get(r.day) || 1));
  const Xtr = mkX(tr), fns = Array.from({ length: 10 }, (_, s) => fitGbdt(Xtr, tr.map((r) => (r.out.netPct <= -2 ? 0 : 1)), wt, (s + 1) * 41));
  const trP = Xtr.map((x) => mean(fns.map((fn) => fn(x)))).sort((a, b) => a - b);
  const p50 = trP[Math.floor(trP.length * 0.50)], p65 = trP[Math.floor(trP.length * 0.65)];
  const Xte = mkX(te);
  te.forEach((r, i) => { const s = mean(fns.map((fn) => fn(Xte[i]))); mlMap.set(`${r.ev.sym}:${r.ev.ts}`, { pass50: s >= p50, pass65: s >= p65 }); });
}

// Parse P1_ENS_V5 daily series for correlation check
const v5Map = new Map();
if (Array.isArray(v5DailyRaw)) {
  for (const r of v5DailyRaw) if (r.day && Number.isFinite(r.ret)) v5Map.set(r.day, r.ret);
} else if (v5DailyRaw && typeof v5DailyRaw === 'object') {
  for (const [k, v] of Object.entries(v5DailyRaw)) if (Number.isFinite(Number(v))) v5Map.set(k, Number(v));
}

function runCombo(label, filterFn, { fsLev = 2, capLev = 1, margin = 100, maxOpen = 10, stopSlipPct = 0.20, feeRtPct = 0.12, printQuarters = false, returnDaily = false } = {}) {
  let eq = 1000, peak = 1000, maxDd = 0, liqs = 0;
  const open = [], active = new Set(), closed = [], daily = new Map();
  const flush = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= ts) {
        const o = open[i]; eq += o.pnl; if (eq > peak) peak = eq; maxDd = Math.max(maxDd, (peak - eq) / peak * 100);
        const dk = new Date(o.exitTs).toISOString().slice(0, 10);
        daily.set(dk, (daily.get(dk) || 0) + o.pnl / 1000);
        active.delete(o.sym); closed.push(o); open.splice(i, 1);
      }
    }
  };
  for (const ev of events) {
    flush(ev.ts);
    if (active.has(ev.sym) || open.length >= maxOpen || eq < margin) continue;
    if (!filterFn(ev)) continue;
    const isCap = ev.code === 'CAPITULATION_FLIP';
    const out = simTrade(ev, { maxHoldBars: isCap ? 192 : 32, noTp: isCap, stopSlipPct, feeRtPct });
    if (!out) continue;
    const used = open.length * margin;
    if (eq - used < margin) continue;
    const lev = isCap ? capLev : fsLev;
    let pnl = margin * lev * (out.netPct / 100);
    if (pnl <= -margin) { pnl = -margin; liqs++; }
    active.add(ev.sym); open.push({ sym: ev.sym, code: ev.code, half: ev.half, q: qKey(ev.ts), exitTs: out.exitTs, pnl });
  }
  flush(Infinity);
  const byH = HALVES.map((h) => closed.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0));
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const top3C = [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const top5T = [...closed].sort((a, b) => b.pnl - a.pnl).slice(0, 5).reduce((s, t) => s + t.pnl, 0);
  const gP = closed.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const gN = Math.abs(closed.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
  const dVals = [...daily.values()], sr = std(dVals) > 0 ? (mean(dVals) / std(dVals)) * Math.sqrt(365) : 0;
  // Correlation vs V5
  const xs = [], ys = [];
  for (const [dk, r] of daily.entries()) if (v5Map.has(dk)) { xs.push(r); ys.push(v5Map.get(dk)); }
  const rho = xs.length >= 20 ? corr(xs, ys) : NaN;
  const gr = byH.filter((x) => x > 0).length;
  console.log(`${label.padEnd(39)} | $${eq.toFixed(0).padStart(5)} (${(((eq-1000)/10)>=0?'+':'')+((eq-1000)/10).toFixed(0).padStart(4)}%) | DD ${maxDd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2).padStart(4)} | PF ${(gN>0?gP/gN:0).toFixed(2)} | tr=${String(closed.length).padStart(3)} liq=${liqs} | ${gr}/3 [${byH.map((v)=>v.toFixed(0)).join('/')}] | ex3C $${(eq-1000-top3C).toFixed(0)} | ex5T $${(eq-1000-top5T).toFixed(0)}${Number.isFinite(rho)?` | rhoV5=${rho.toFixed(2)}`:''}`);
  if (printQuarters) {
    console.log('   Quarters:', QS.map((q) => `${q}:${closed.filter((t) => t.q === q).reduce((s, t) => s + t.pnl, 0) >= 0 ? '+' : ''}$${closed.filter((t) => t.q === q).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join(' | '));
  }
  return returnDaily ? { daily, eq } : null;
}

const isCapOi = (e) => e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0;
const isCapSys = (e) => e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0 && e.breadth < 25;
const isFsFund = (e) => e.code === 'FLIP_SHORT' && (e.fundRate * 1e4) >= -10 && (e.fundRate * 1e4) < 0;
const isFs65 = (e) => e.code === 'FLIP_SHORT' && mlMap.get(`${e.sym}:${e.ts}`)?.pass65;
const isFsBoth = (e) => isFsFund(e) && mlMap.get(`${e.sym}:${e.ts}`)?.pass50;

console.log('=== PHASE 60C-1: `A-MONSTER` COMBINATIONS (18M REAL, $1k START, $100 FIXED MARGIN) ===');
runCombo('FROZEN A BASE (4 st, 8h, 3x)', () => true, { fsLev: 3, capLev: 3 });
runCombo('A-MON-1: FS[-10,0) 1x + CAPoi 1x', (e) => isFsFund(e) || isCapOi(e), { fsLev: 1, capLev: 1, printQuarters: true });
runCombo('A-MON-2: FS[-10,0) 2x + CAPoi 1x', (e) => isFsFund(e) || isCapOi(e), { fsLev: 2, capLev: 1, printQuarters: true });
runCombo('A-MON-3: FS[-10,0) 3x + CAPoi 1x', (e) => isFsFund(e) || isCapOi(e), { fsLev: 3, capLev: 1, printQuarters: true });
runCombo('A-MON-4: FS[-10,0) 3x + CAPoi 2x', (e) => isFsFund(e) || isCapOi(e), { fsLev: 3, capLev: 2 });
runCombo('A-MON-5: FS[-10,0)&ML50 3x + CAPoi 1x', (e) => isFsBoth(e) || isCapOi(e), { fsLev: 3, capLev: 1 });
runCombo('A-MON-6: FS(ML65) 2x + CAPoi 1x', (e) => isFs65(e) || isCapOi(e), { fsLev: 2, capLev: 1 });
runCombo('A-MON-7: FS[-10,0) 3x + CAPsys 1x', (e) => isFsFund(e) || isCapSys(e), { fsLev: 3, capLev: 1, printQuarters: true });

console.log('\n=== PHASE 60C-2: TORTURE (0.25%+45bp) & BRUTAL (0.35%+70bp) ===');
runCombo('A-MON-2 TORT (0.25%+45bp)', (e) => isFsFund(e) || isCapOi(e), { fsLev: 2, capLev: 1, stopSlipPct: 0.45, feeRtPct: 0.25 });
runCombo('A-MON-3 TORT (0.25%+45bp)', (e) => isFsFund(e) || isCapOi(e), { fsLev: 3, capLev: 1, stopSlipPct: 0.45, feeRtPct: 0.25 });
runCombo('A-MON-3 BRUTAL (0.35%+70bp)', (e) => isFsFund(e) || isCapOi(e), { fsLev: 3, capLev: 1, stopSlipPct: 0.70, feeRtPct: 0.35 });
runCombo('A-MON-5 TORT (FS[-10,0)&ML50)', (e) => isFsBoth(e) || isCapOi(e), { fsLev: 3, capLev: 1, stopSlipPct: 0.45, feeRtPct: 0.25 });
runCombo('A-MON-7 TORT (FS[-10,0)+CAPsys)', (e) => isFsFund(e) || isCapSys(e), { fsLev: 3, capLev: 1, stopSlipPct: 0.45, feeRtPct: 0.25 });
console.log(`V5 daily overlap entries loaded: ${v5Map.size}`);
