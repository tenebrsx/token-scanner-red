/**
 * PHASE 61B — EXECUTIONER AUDIT & PORTFOLIO REBUILD OF ALL 4 REWORKED `WALLET A` SIGNALS
 * Tests whether the Phase 61 breakthroughs survive:
 *   - Strict capital-constrained portfolio ($1k start, $100 fixed margin, maxOpen=10, 0 liqs)
 *   - 542-day honest zero-filled SR + exact correlation `rho(V5)` (using clean vy2!)
 *   - 6 independent quarters (25Q3..26Q4), EX-3C, EX-3D, EX-5T
 *   - TORTURE (0.25% RT + 45 bp stop-slip) & BRUTAL (0.35% RT + 70 bp stop-slip)
 *   - SL plateau (4x / 5x / 6x / 8x ATR) to kill any overfit spike!
 */
import fs from 'node:fs/promises';
const { events } = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json', 'utf8'));
const v5Raw = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json', 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const allDays = [...v5ByDay.keys()].sort();
const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const QS = ['2025Q3', '2025Q4', '2026Q1', '2026Q2', '2026Q3', '2026Q4'];
const BAR_MS = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pearson = (xs, ys) => {
  const mx = mean(xs), my = mean(ys);
  const num = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0);
  const vx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  const vy = ys.reduce((a, y) => a + (y - my) ** 2, 0);
  return vx > 0 && vy > 0 ? num / Math.sqrt(vx * vy) : 0;
};
const qKey = (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}Q${Math.floor(d.getUTCMonth() / 3) + 1}`; };

function evalEv(ev, { bars = 32, startBar = 0, invert = false, slAtr = 6.0, tp1Atr = 0, tp2Atr = 0, useLivePlan = false, stopSlipPct = 0.20, feeRtPct = 0.12 } = {}) {
  if (!ev.fwd || ev.fwd.length <= startBar + 2) return null;
  const entry = startBar === 0 ? ev.nextOpen : ev.fwd[startBar][0];
  if (!(entry > 0)) return null;
  const isShort = invert ? ev.dir !== 'SHORT' : ev.dir === 'SHORT';
  const atr = ev.atr || entry * 0.015;
  let sl = useLivePlan && !invert ? ev.sl : (slAtr > 0 ? (isShort ? entry + atr * slAtr : entry - atr * slAtr) : 0);
  let tp1 = useLivePlan && !invert ? ev.tp1 : (tp1Atr > 0 ? (isShort ? entry - atr * tp1Atr : entry + atr * tp1Atr) : 0);
  let tp2 = useLivePlan && !invert ? ev.tp2 : (tp2Atr > 0 ? (isShort ? entry - atr * tp2Atr : entry + atr * tp2Atr) : 0);
  if (sl > 0 && ((isShort && entry >= sl) || (!isShort && entry <= sl))) return null;
  let curSl = sl, t1 = false, xp = entry, cf = 0, exitIdx = Math.min(ev.fwd.length, startBar + bars) - 1;
  const end = Math.min(ev.fwd.length, startBar + bars);
  for (let f = startBar; f < end; f++) {
    const [o, hi, lo, cl, bf] = ev.fwd[f]; cf += bf;
    if (curSl > 0 && (isShort ? hi >= curSl : lo <= curSl)) {
      const fill = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
      xp = isShort ? fill * (1 + stopSlipPct / 100) : fill * (1 - stopSlipPct / 100);
      exitIdx = f; break;
    }
    if (tp2 > 0 && (isShort ? lo <= tp2 : hi >= tp2)) { xp = tp2; exitIdx = f; break; }
    if (!t1 && tp1 > 0 && (isShort ? lo <= tp1 : hi >= tp1)) { t1 = true; curSl = entry; }
    if (f === end - 1) xp = cl;
  }
  const leg = (a, b) => (isShort ? (a - b) / a : (b - a) / a) * 100;
  const g = t1 && tp1 > 0 && tp2 > 0 ? 0.5 * leg(entry, tp1) + 0.5 * leg(entry, xp) : leg(entry, xp);
  return { r: g + (isShort ? cf * 100 : -cf * 100) - feeRtPct, exitTs: ev.ts + (exitIdx + 1) * BAR_MS };
}

function runPort(label, routeFn, { margin = 100, maxOpen = 10, stopSlipPct = 0.20, feeRtPct = 0.12, printQ = false } = {}) {
  let eq = 1000, pk = 1000, dd = 0, maxG = 0, liqs = 0;
  const open = [], active = new Set(), closed = [], dailyUsd = new Map();
  const flush = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= ts) {
        const o = open[i]; eq += o.pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100);
        const dk = new Date(o.exitTs).toISOString().slice(0, 10);
        dailyUsd.set(dk, (dailyUsd.get(dk) || 0) + o.pnl);
        active.delete(o.sym); closed.push(o); open.splice(i, 1);
      }
    }
  };
  for (const ev of events) {
    flush(ev.ts);
    if (active.has(ev.sym) || open.length >= maxOpen || eq < margin) continue;
    const cfg = routeFn(ev);
    if (!cfg) continue;
    const out = evalEv(ev, { ...cfg, stopSlipPct, feeRtPct });
    if (!out) continue;
    const used = open.length * margin; if (eq - used < margin) continue;
    const notional = margin * (cfg.lev || 1);
    let pnl = notional * (out.r / 100);
    if (pnl <= -margin) { pnl = -margin; liqs++; }
    active.add(ev.sym); open.push({ sym: ev.sym, day: new Date(ev.ts).toISOString().slice(0, 10), q: qKey(ev.ts), half: ev.half, notional, exitTs: out.exitTs, pnl });
    maxG = Math.max(maxG, open.reduce((s, o) => s + o.notional, 0) / eq);
  }
  flush(Infinity);
  const byH = HALVES.map((h) => closed.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0));
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const top3C = [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const byD = new Map(); for (const t of closed) byD.set(t.day, (byD.get(t.day) || 0) + t.pnl);
  const top3D = [...byD.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const top5T = [...closed].sort((a, b) => b.pnl - a.pnl).slice(0, 5).reduce((s, t) => s + t.pnl, 0);
  const gP = closed.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const gN = Math.abs(closed.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
  const dRet = allDays.map((d) => (dailyUsd.get(d) || 0) / 1000);
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const rho = pearson(dRet, v5Ret);
  const wr = closed.length ? closed.filter((t) => t.pnl > 0).length / closed.length * 100 : 0;
  console.log(`${label.padEnd(36)} | $${eq.toFixed(0).padStart(4)} | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2).padStart(4)} | PF ${(gN>0?gP/gN:0).toFixed(2)} | WR ${wr.toFixed(0)}% | liq=${liqs} tr=${String(closed.length).padStart(3)} | [${byH.map((v)=>v.toFixed(0)).join('/')}] | ex3C $${(eq-1000-top3C).toFixed(0)} | ex3D $${(eq-1000-top3D).toFixed(0)} | ex5T $${(eq-1000-top5T).toFixed(0)} | rho=${rho.toFixed(2)}`);
  if (printQ) console.log('   Q:', QS.map((q) => `${q}:$${closed.filter((t) => t.q === q).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join(' | '));
  return dRet;
}

console.log('=== 1. `STRONG_SHORT` REWORK: IS `INV + v5_cvdZ > +0.5` REAL OR 3 COINS? ===');
const rSsInvAll = runPort('SS-INV all (BUY 8h, SL6, 1x)', (e) => e.code === 'STRONG_SHORT' ? { bars: 32, invert: true, slAtr: 6, lev: 1 } : null, { printQ: true });
runPort('SS-INV v5_cvdZ>0.5 (8h, SL6, 1x)', (e) => (e.code === 'STRONG_SHORT' && e.v5?.cvdZ > 0.5) ? { bars: 32, invert: true, slAtr: 6, lev: 1 } : null, { printQ: true });
runPort('SS-INV v5_cvdZ>0.5 (8h, SL4, 1x)', (e) => (e.code === 'STRONG_SHORT' && e.v5?.cvdZ > 0.5) ? { bars: 32, invert: true, slAtr: 4, lev: 1 } : null);
runPort('SS-INV v5_cvdZ>0.5 (8h, SL6, TORT)', (e) => (e.code === 'STRONG_SHORT' && e.v5?.cvdZ > 0.5) ? { bars: 32, invert: true, slAtr: 6, lev: 1 } : null, { stopSlipPct: 0.45, feeRtPct: 0.25 });
// Also check ORIG STRONG_SHORT 72h!
runPort('SS-ORIG 72h NO-TP (SL6, 1x)', (e) => e.code === 'STRONG_SHORT' ? { bars: 288, slAtr: 6, lev: 1 } : null);

console.log('\n=== 2. `FLIP_SHORT` REWORK: SL PLATEAU (4x / 5x / 6x / 8x ATR, fund<0, 24h vs 48h!) ===');
for (const slAtr of [2.8, 4.0, 5.0, 6.0, 8.0]) {
  runPort(`FS(fund<0) 24h SL=${slAtr}x (1x)`, (e) => (e.code === 'FLIP_SHORT' && e.fundRate < 0) ? { bars: 96, slAtr, lev: 1 } : null);
}
const rFs48 = runPort('FS(fund<0) 48h SL=6x (1x, REAL)', (e) => (e.code === 'FLIP_SHORT' && e.fundRate < 0) ? { bars: 192, slAtr: 6, lev: 1 } : null, { printQ: true });
runPort('FS(fund<0) 48h SL=6x (1x, TORT)', (e) => (e.code === 'FLIP_SHORT' && e.fundRate < 0) ? { bars: 192, slAtr: 6, lev: 1 } : null, { stopSlipPct: 0.45, feeRtPct: 0.25 });
runPort('FS(fund<0) 48h SL=6x (1x, BRUTAL)', (e) => (e.code === 'FLIP_SHORT' && e.fundRate < 0) ? { bars: 192, slAtr: 6, lev: 1 } : null, { stopSlipPct: 0.70, feeRtPct: 0.35 });

console.log('\n=== 3. `CAPITULATION_FLIP` REWORK: WAIT +4H vs SL 6x 48H vs BOTH! ===');
const rCapWait = runPort('CAP WAIT+4h, SL2.8x, 8h (1x)', (e) => e.code === 'CAPITULATION_FLIP' ? { bars: 32, startBar: 16, slAtr: 2.8, tp1Atr: 1.5, tp2Atr: 3.2, lev: 1 } : null, { printQ: true });
runPort('CAP WAIT+4h, SL2.8x, 8h (TORT)', (e) => e.code === 'CAPITULATION_FLIP' ? { bars: 32, startBar: 16, slAtr: 2.8, tp1Atr: 1.5, tp2Atr: 3.2, lev: 1 } : null, { stopSlipPct: 0.45, feeRtPct: 0.25 });
const rCap48 = runPort('CAP(oi<0) 48h SL=6x (1x, REAL)', (e) => (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0) ? { bars: 192, slAtr: 6, lev: 1 } : null, { printQ: true });
runPort('CAP(oi<0) 48h SL=6x (1x, TORT)', (e) => (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0) ? { bars: 192, slAtr: 6, lev: 1 } : null, { stopSlipPct: 0.45, feeRtPct: 0.25 });
runPort('CAP(oi<0) WAIT+4h 48h SL=6x (1x)', (e) => (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0) ? { bars: 192, startBar: 16, slAtr: 6, lev: 1 } : null);
runPort('CAP(distLow<1.5) 48h SL=6x (1x)', (e) => (e.code === 'CAPITULATION_FLIP' && e.distLowAtr < 1.5) ? { bars: 192, slAtr: 6, lev: 1 } : null, { printQ: true });

console.log('\n=== 4. `WALLET A-REBORN` (`<= 1.0x`, `0` LIQS, ALL 3 REWORKED CORE STATES!) ===');
const rebornFn = (useSsInv) => (e) => {
  if (e.code === 'FLIP_SHORT' && e.fundRate < 0) return { bars: 192, slAtr: 6, lev: 1 };
  if (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0) return { bars: 192, slAtr: 6, lev: 1 };
  if (useSsInv && e.code === 'STRONG_SHORT' && e.v5?.cvdZ > 0.5) return { bars: 32, invert: true, slAtr: 6, lev: 1 };
  return null;
};
const rReborn2 = runPort('A-REBORN (FS48+CAP48, <=1.0x!)', rebornFn(false), { printQ: true });
runPort('A-REBORN (FS48+CAP48, TORT)', rebornFn(false), { stopSlipPct: 0.45, feeRtPct: 0.25 });
runPort('A-REBORN (FS48+CAP48, BRUTAL)', rebornFn(false), { stopSlipPct: 0.70, feeRtPct: 0.35 });
const rReborn3 = runPort('A-REBORN+SSINV (3 states, <=1.0x!)', rebornFn(true), { printQ: true });
runPort('A-REBORN+SSINV (TORT)', rebornFn(true), { stopSlipPct: 0.45, feeRtPct: 0.25 });
runPort('A-REBORN+SSINV (BRUTAL)', rebornFn(true), { stopSlipPct: 0.70, feeRtPct: 0.35 });
runPort('A-REBORN+CAPWAIT4h (<=1.0x!)', (e) => {
  if (e.code === 'FLIP_SHORT' && e.fundRate < 0) return { bars: 192, slAtr: 6, lev: 1 };
  if (e.code === 'CAPITULATION_FLIP') return { bars: 32, startBar: 16, slAtr: 2.8, tp1Atr: 1.5, tp2Atr: 3.2, lev: 1 };
  if (e.code === 'STRONG_SHORT' && e.v5?.cvdZ > 0.5) return { bars: 32, invert: true, slAtr: 6, lev: 1 };
  return null;
}, { printQ: true });

console.log('\n=== 5. BLEND INTO `P1_ENS_V5` (`18M`, `542` DAYS) ===');
const blend = (lbl, rs) => {
  let eq = 10_000, pk = 10_000, dd = 0;
  for (const r of rs) { eq *= 1 + r; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); }
  const cagr = ((eq / 10_000) ** (365 / rs.length) - 1) * 100;
  const sr = std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0;
  console.log(`  ${lbl.padEnd(36)} | $${eq.toFixed(0).padStart(6)} | CAGR ${cagr.toFixed(1).padStart(5)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${(cagr/dd).toFixed(2)}`);
};
blend('100% P1_ENS_V5', v5Ret);
blend('75% V5 + 25% A-REBORN (<=1.0x)', v5Ret.map((r, i) => 0.75 * r + 0.25 * rReborn2[i]));
blend('75% V5 + 25% A-REBORN+SSINV (<=1x)', v5Ret.map((r, i) => 0.75 * r + 0.25 * rReborn3[i]));
blend('60% V5 + 40% A-REBORN+SSINV (<=1x)', v5Ret.map((r, i) => 0.60 * r + 0.40 * rReborn3[i]));
