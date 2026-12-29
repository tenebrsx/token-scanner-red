/**
 * PHASE 60D — EXECUTIONER CHECK ON `A-MON-3` & `FS[-10,0)` + EXACT `P1_ENS_V5` BLEND (`542` DAYS)
 */
import fs from 'node:fs/promises';
const { events } = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json', 'utf8'));
const v5Raw = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json', 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const allDays = [...v5ByDay.keys()].sort();
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const QS = ['2025Q3', '2025Q4', '2026Q1', '2026Q2', '2026Q3', '2026Q4'];
const BAR_MS = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const corr = (xs, ys) => {
  const mx = mean(xs), my = mean(ys); let n = 0, vx = 0, vy = 0;
  for (let i = 0; i < xs.length; i++) { const dx = xs[i] - mx, dy = ys[i] - my; n += dx * dy; vx += dx * dx; vy += dy * vy; }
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

function run(label, filterFn, { fsLev = 3, capLev = 1, margin = 100, maxOpen = 10, stopSlipPct = 0.20, feeRtPct = 0.12, printQ = false } = {}) {
  let eq = 1000, peak = 1000, maxDd = 0, maxGross = 0, liqs = 0;
  const open = [], active = new Set(), closed = [], dailyUsd = new Map();
  const flush = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= ts) {
        const o = open[i]; eq += o.pnl; if (eq > peak) peak = eq; maxDd = Math.max(maxDd, (peak - eq) / peak * 100);
        const dk = new Date(o.exitTs).toISOString().slice(0, 10);
        dailyUsd.set(dk, (dailyUsd.get(dk) || 0) + o.pnl);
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
    const used = open.length * margin; if (eq - used < margin) continue;
    const lev = isCap ? capLev : fsLev;
    const notional = margin * lev;
    let pnl = notional * (out.netPct / 100);
    if (pnl <= -margin) { pnl = -margin; liqs++; }
    active.add(ev.sym); open.push({ sym: ev.sym, day: new Date(ev.ts).toISOString().slice(0, 10), q: qKey(ev.ts), half: ev.half, notional, exitTs: out.exitTs, pnl });
    const grossX = open.reduce((s, o) => s + o.notional, 0) / eq;
    if (grossX > maxGross) maxGross = grossX;
  }
  flush(Infinity);
  const byH = HALVES.map((h) => closed.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0));
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const top3C = [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const byD = new Map(); for (const t of closed) byD.set(t.day, (byD.get(t.day) || 0) + t.pnl);
  const top3D = [...byD.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const top5T = [...closed].sort((a, b) => b.pnl - a.pnl).slice(0, 5).reduce((s, t) => s + t.pnl, 0);
  const dRet = allDays.map((d) => (dailyUsd.get(d) || 0) / 1000);
  const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const rho = corr(dRet, v5Ret);
  console.log(`${label.padEnd(36)} | $${eq.toFixed(0).padStart(4)} | DD ${maxDd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2).padStart(4)} | maxG ${maxGross.toFixed(2)}x | liq=${liqs} | tr=${String(closed.length).padStart(3)} | [${byH.map((v)=>v.toFixed(0)).join('/')}] | ex3C $${(eq-1000-top3C).toFixed(0)} | ex3D $${(eq-1000-top3D).toFixed(0)} | ex5T $${(eq-1000-top5T).toFixed(0)} | rhoV5=${rho.toFixed(3)}`);
  if (printQ) console.log('   Q:', QS.map((q) => `${q}:$${closed.filter((t) => t.q === q).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join(' | '));
  return dRet;
}

const isFsF = (e) => e.code === 'FLIP_SHORT' && (e.fundRate * 1e4) >= -10 && (e.fundRate * 1e4) < 0;
const isCapOi = (e) => e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0;

console.log('=== PHASE 60D-1: STANDALONE & EX-CLUSTER / EX-COIN TORTURE (`542` DAYS) ===');
const rFs = run('FS[-10,0) 3x REAL', isFsF, { fsLev: 3, printQ: true });
run('FS[-10,0) 3x TORT (0.25%+45bp)', isFsF, { fsLev: 3, stopSlipPct: 0.45, feeRtPct: 0.25 });
run('FS[-10,0) 3x BRUTAL (0.35%+70bp)', isFsF, { fsLev: 3, stopSlipPct: 0.70, feeRtPct: 0.35 });
const rCap = run('CAP(oi<0 48h) 1x REAL', isCapOi, { capLev: 1, printQ: true });
run('CAP(oi<0 48h) 1x TORT', isCapOi, { capLev: 1, stopSlipPct: 0.45, feeRtPct: 0.25 });
const rMon1 = run('A-MON-1 (FS 1x + CAP 1x, <=1.0x!)', (e) => isFsF(e) || isCapOi(e), { fsLev: 1, capLev: 1, printQ: true });
const rMon3 = run('A-MON-3 (FS 3x + CAP 1x, REAL)', (e) => isFsF(e) || isCapOi(e), { fsLev: 3, capLev: 1, printQ: true });
run('A-MON-3 TORT (0.25%+45bp)', (e) => isFsF(e) || isCapOi(e), { fsLev: 3, capLev: 1, stopSlipPct: 0.45, feeRtPct: 0.25 });
run('A-MON-3 BRUTAL (0.35%+70bp)', (e) => isFsF(e) || isCapOi(e), { fsLev: 3, capLev: 1, stopSlipPct: 0.70, feeRtPct: 0.35 });

console.log('\n=== PHASE 60D-2: DOES `A-MON` IMPROVE `P1_ENS_V5`? (18M, 542 DAYS, 0%->25% BLEND!) ===');
const v5R = allDays.map((d) => v5ByDay.get(d) || 0);
function blendStats(label, rs) {
  let eq = 10_000, pk = 10_000, dd = 0;
  const h1 = [], h2 = [], h3 = [];
  for (let i = 0; i < rs.length; i++) {
    eq *= 1 + rs[i]; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100);
    if (allDays[i] < '2026-01-01') h1.push(rs[i]);
    else if (allDays[i] < '2026-07-01') h2.push(rs[i]);
    else h3.push(rs[i]);
  }
  const cagr = ((eq / 10_000) ** (365 / rs.length) - 1) * 100;
  const sr = std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0;
  const s3 = [h1, h2, h3].map((a) => ((a.reduce((p, r) => p * (1 + r), 1) - 1) * 100).toFixed(1) + '%');
  console.log(`${label.padEnd(36)} | $${eq.toFixed(0).padStart(6)} | CAGR ${cagr.toFixed(1).padStart(5)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${(cagr/dd).toFixed(2)} | [${s3.join(' / ')}]`);
}
blendStats('100% P1_ENS_V5 (live core)', v5R);
blendStats('85% V5 + 15% A-MON-1 (<=1.0x)', v5R.map((r, i) => 0.85 * r + 0.15 * rMon1[i]));
blendStats('80% V5 + 20% A-MON-3 (FS3x+CAP1x)', v5R.map((r, i) => 0.80 * r + 0.20 * rMon3[i]));
blendStats('80% V5 + 20% FS[-10,0) 3x ONLY!', v5R.map((r, i) => 0.80 * r + 0.20 * rFs[i]));
blendStats('80% V5 + 20% CAP(oi<0 48h) 1x ONLY', v5R.map((r, i) => 0.80 * r + 0.20 * rCap[i]));
