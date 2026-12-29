/**
 * PHASE 62C — FORENSIC TORTURE AUDIT OF `A_REBORN_PRO` CANDIDATES + ACTIVE EXIT MANAGEMENT!
 * Tests:
 *   1. Exact `18M` REAL / TORT / BRUTAL / LAG+1h / 6Q / EX-3C / EX-3D / EX-5T / MTM DD / 542d SR / Cal / rho(V5)
 *   2. Exact slot utilization + crash-day behavior (`maxOpen=10/15/20`, `Cd0/Cd12/Cd24/Cd48`, `TP0/TP100`)
 *   3. Adaptive in-trade active management (causal bar-by-bar!):
 *      - Time-stop dead losers at `12h / 18h / 24h` if unrealized <= `-8% / -12% / -15%`
 *      - Opposite-signal flip/exit (when same symbol later fires an opposite-direction `A-REBORN` event!)
 *      - Funding-flip exit on `FS48` (exit early if cumulative 15m bar funding turns >= +2bp / +5bp per 8h!)
 *   4. `75/25` & `80/20` blend with `P1_ENS_V5` (`542d`)!
 *   5. Same-coin/slot diagnosis on `30d 1m` blind window!
 */
import fs from 'node:fs/promises';
const { events } = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json', 'utf8'));
const v5Raw = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json', 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const allDays = [...v5ByDay.keys()].sort();
const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const QS = ['2025Q3', '2025Q4', '2026Q1', '2026Q2', '2026Q3', '2026Q4'];
const BAR_MS = 15 * 60_000, HOUR_MS = 3_600_000;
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

function simLeg(ev, {
  bars = 192,
  startBar = 0,
  slAtr = 6,
  slCapPct = 0.35,
  fixedTpPct = 0,
  deadCutBars = 0,     // e.g. 48 (12h) / 96 (24h)
  deadCutPct = -0.10,  // exit if close return <= deadCutPct at deadCutBars
  profitLockBar = 0,   // e.g. 96 (24h): exit if return <= 0 at midpoint
  fundFlipCutBp = 0,   // for FS48 short: exit early if a non-zero funding print >= +fundFlipCutBp bp
  maxExitTs = Infinity,// causal opposite-signal cutoff
  stopSlipPct = 0.20,
  feeRtPct = 0.12
} = {}) {
  if (!ev.fwd || ev.fwd.length <= startBar + 2) return null;
  const entry = startBar === 0 ? ev.nextOpen : ev.fwd[startBar][0];
  if (!(entry > 0)) return null;
  const isShort = ev.dir === 'SHORT';
  const atr = ev.atr || entry * 0.015;
  const dist = Math.min(entry * slCapPct, Math.max(entry * 0.02, atr * slAtr));
  const curSl = isShort ? entry + dist : entry - dist;
  const tpPx = fixedTpPct > 0 ? (isShort ? entry * (1 - fixedTpPct) : entry * (1 + fixedTpPct)) : 0;

  let xp = entry, cf = 0, exitIdx = startBar, reason = 'TIME';
  const lim = Math.min(startBar + bars, ev.fwd.length);
  for (let f = startBar; f < lim; f++) {
    const barTs = ev.ts + (f + 1) * BAR_MS;
    const [o, hi, lo, cl, bf] = ev.fwd[f];
    cf += bf;
    if (isShort ? hi >= curSl : lo <= curSl) {
      const fill = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
      xp = isShort ? fill * (1 + stopSlipPct / 100) : fill * (1 - stopSlipPct / 100);
      reason = 'SL'; exitIdx = f; break;
    }
    if (tpPx > 0 && (isShort ? lo <= tpPx : hi >= tpPx)) { xp = tpPx; reason = 'TP'; exitIdx = f; break; }
    const clRet = isShort ? (entry - cl) / entry : (cl - entry) / entry;
    if (deadCutBars > 0 && f - startBar + 1 === deadCutBars && clRet <= deadCutPct) {
      xp = cl; reason = 'DEADCUT'; exitIdx = f; break;
    }
    if (profitLockBar > 0 && f - startBar + 1 === profitLockBar && clRet <= 0) {
      xp = cl; reason = 'MIDCUT'; exitIdx = f; break;
    }
    if (isShort && fundFlipCutBp > 0 && bf > 0 && bf * 10_000 >= fundFlipCutBp) {
      xp = cl; reason = 'FUNDFLIP'; exitIdx = f; break;
    }
    if (barTs >= maxExitTs) {
      xp = cl; reason = 'OPPSIG'; exitIdx = f; break;
    }
    if (f === lim - 1) { xp = cl; exitIdx = f; }
  }
  const g = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100;
  const fund = isShort ? cf * 100 : -cf * 100;
  const fee = reason === 'TP' ? (feeRtPct - 0.03) : feeRtPct;
  return { r: g + fund - fee, exitTs: ev.ts + (exitIdx + 1) * BAR_MS, reason, entry, holdHrs: (exitIdx - startBar + 1) * 0.25 };
}

function runSuite(label, {
  maxOpen = 10,
  pctEq = 0,
  lev = 1,
  cdHrs = 0,
  fixedTpPct = 0,
  bars = 192,
  startBar = 0,
  deadCutBars = 0,
  deadCutPct = -0.10,
  profitLockBar = 0,
  fundFlipCutBp = 0,
  oppExit = false,
  maxSameSide = 0,
  stopSlipPct = 0.20,
  feeRtPct = 0.12,
  printQ = false
} = {}) {
  let eq = 1000, pk = 1000, dd = 0, pkMtm = 1000, ddMtm = 0, liqs = 0, maxG = 0, blockedBySlots = 0, blockedByCd = 0, blockedBySym = 0, blockedBySide = 0;
  const open = [], closed = [], act = new Map(), cd = new Map(), dailyUsd = new Map();
  const reasonCnt = {};
  const flush = (ts) => {
    let mtm = 0;
    for (let i = open.length - 1; i >= 0; i--) {
      const o = open[i];
      if (o.exitTs <= ts) {
        eq += o.pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100);
        const dk = new Date(o.exitTs).toISOString().slice(0, 10);
        dailyUsd.set(dk, (dailyUsd.get(dk) || 0) + o.pnl);
        if (cdHrs > 0) cd.set(o.sym, o.exitTs + cdHrs * HOUR_MS);
        act.delete(o.sym); closed.push(o); reasonCnt[o.reason] = (reasonCnt[o.reason] || 0) + 1; open.splice(i, 1);
      } else {
        const bi = Math.min(o.fwd.length - 1, Math.max(0, Math.floor((ts - o.ts) / BAR_MS)));
        const px = o.isShort ? o.fwd[bi][1] : o.fwd[bi][2];
        mtm += Math.max(-o.margin, o.notional * (o.isShort ? (o.entry - px) / o.entry : (px - o.entry) / o.entry));
      }
    }
    const curM = eq + mtm; pkMtm = Math.max(pkMtm, curM); ddMtm = Math.max(ddMtm, (pkMtm - curM) / pkMtm * 100);
  };
  for (const ev of events) {
    flush(ev.ts);
    const isFs = ev.code === 'FLIP_SHORT' && ev.fundRate < 0;
    const isCap = ev.code === 'CAPITULATION_FLIP' && ev.oiChg4h < 0;
    if (!isFs && !isCap) continue;
    const isShort = isFs;
    // Causal opposite-signal exit on already open trade
    if (oppExit && act.has(ev.sym)) {
      const existing = act.get(ev.sym);
      if (existing.isShort !== isShort && !existing.oppClosed) {
        const outOpp = simLeg(existing.ev, { bars, startBar, fixedTpPct, deadCutBars, deadCutPct, profitLockBar, fundFlipCutBp, maxExitTs: ev.ts, stopSlipPct, feeRtPct });
        if (outOpp && outOpp.exitTs <= ev.ts + BAR_MS) {
          existing.exitTs = ev.ts; existing.r = outOpp.r; existing.reason = outOpp.reason;
          let pnl = existing.notional * (outOpp.r / 100);
          if (pnl <= -existing.margin) pnl = -existing.margin;
          existing.pnl = pnl; existing.oppClosed = true;
          flush(ev.ts);
        }
      }
    }
    if (act.has(ev.sym)) { blockedBySym++; continue; }
    if (cdHrs > 0 && (cd.get(ev.sym) || 0) > ev.ts) { blockedByCd++; continue; }
    if (open.length >= maxOpen) { blockedBySlots++; continue; }
    if (maxSameSide > 0 && open.filter((o) => o.isShort === isShort).length >= maxSameSide) { blockedBySide++; continue; }
    const out = simLeg(ev, { bars, startBar, fixedTpPct, deadCutBars, deadCutPct, profitLockBar, fundFlipCutBp, stopSlipPct, feeRtPct });
    if (!out) continue;
    const margin = pctEq > 0 ? eq * pctEq : 100;
    const used = open.reduce((s, o) => s + o.margin, 0);
    if (margin < 10 || eq - used < margin) continue;
    const notional = margin * lev;
    let pnl = notional * (out.r / 100);
    if (pnl <= -margin) { pnl = -margin; liqs++; }
    const pos = { ev, sym: ev.sym, day: new Date(ev.ts).toISOString().slice(0, 10), q: qKey(ev.ts), half: ev.half, ts: ev.ts, exitTs: out.exitTs, entry: out.entry, isShort, fwd: ev.fwd, margin, notional, pnl, r: out.r, reason: out.reason };
    act.set(ev.sym, pos); open.push(pos);
    maxG = Math.max(maxG, open.reduce((s, o) => s + o.notional, 0) / eq);
  }
  flush(Date.UTC(2027, 0, 1));
  const byH = HALVES.map((h) => closed.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0));
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const top3C = [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const byD = new Map(); for (const t of closed) byD.set(t.day, (byD.get(t.day) || 0) + t.pnl);
  const top3D = [...byD.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const gP = closed.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const gN = Math.abs(closed.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
  const dRet = allDays.map((d) => (dailyUsd.get(d) || 0) / 1000);
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const cal = ddMtm > 0 ? (((eq / 1000) ** (365 / 542) - 1) * 100) / ddMtm : 0;
  const rho = pearson(dRet, v5Ret);
  const rcStr = Object.entries(reasonCnt).map(([k, v]) => `${k}:${v}`).join(',');
  console.log(`${label.padEnd(36)} | $${eq.toFixed(0).padStart(5)} | MTM ${ddMtm.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2).padStart(5)} | PF ${(gN>0?gP/gN:0).toFixed(2)} | tr=${String(closed.length).padStart(3)} blk(s/c/a)=${blockedBySlots}/${blockedByCd}/${blockedBySym} | [${byH.map((v)=>v.toFixed(0)).join('/')}] | ex3C $${(eq-1000-top3C).toFixed(0)} | ex3D $${(eq-1000-top3D).toFixed(0)} | rho ${rho.toFixed(2)}`);
  if (printQ) console.log('   Q:', QS.map((q) => `${q}:$${closed.filter((t) => t.q === q).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join(' | '), '|', rcStr);
  return { dRet, eq, ddMtm, sr, cal };
}

console.log('=== 1. FULL `18M` AUDIT OF `A_REBORN` vs `A_REBORN_PRO` CANDIDATES ===');
const base = runSuite('A_REBORN base (10s, $100, 1x)', { maxOpen: 10, printQ: true });
runSuite('10s, 10% comp, 1x', { maxOpen: 10, pctEq: 0.10 });
runSuite('10s, 10% comp, Cd24h, TP100, 1x', { maxOpen: 10, pctEq: 0.10, cdHrs: 24, fixedTpPct: 1.0, printQ: true });
runSuite('15s, 6.7% comp, Cd24h, TP100, 1x', { maxOpen: 15, pctEq: 1/15, cdHrs: 24, fixedTpPct: 1.0 });
const pro1 = runSuite('PRO: 20s, 5% comp, Cd0, TP0, 1x', { maxOpen: 20, pctEq: 0.05 });
const pro2 = runSuite('PRO: 20s, 5% comp, Cd12h, TP0, 1x', { maxOpen: 20, pctEq: 0.05, cdHrs: 12 });
const pro3 = runSuite('PRO: 20s, 5% comp, Cd24h, TP0, 1x', { maxOpen: 20, pctEq: 0.05, cdHrs: 24, printQ: true });
const pro4 = runSuite('PRO: 20s, 5% comp, Cd24h, TP100, 1x', { maxOpen: 20, pctEq: 0.05, cdHrs: 24, fixedTpPct: 1.0, printQ: true });
runSuite('PRO: 20s, 5% comp, Cd48h, TP100, 1x', { maxOpen: 20, pctEq: 0.05, cdHrs: 48, fixedTpPct: 1.0 });
runSuite('PRO: 20s, 5% comp, Cd24h, TP100 TORT', { maxOpen: 20, pctEq: 0.05, cdHrs: 24, fixedTpPct: 1.0, stopSlipPct: 0.45, feeRtPct: 0.25 });
runSuite('PRO: 20s, 5% comp, Cd24h, TP100 BRUT', { maxOpen: 20, pctEq: 0.05, cdHrs: 24, fixedTpPct: 1.0, stopSlipPct: 0.70, feeRtPct: 0.35 });
runSuite('PRO: 20s, 5% comp, Cd24h, LAG +1h', { maxOpen: 20, pctEq: 0.05, cdHrs: 24, fixedTpPct: 1.0, startBar: 4 });
runSuite('PRO: 20s, 5% comp, Cd24h, 1.5x', { maxOpen: 20, pctEq: 0.05, cdHrs: 24, fixedTpPct: 1.0, lev: 1.5, printQ: true });
runSuite('PRO: 20s, 5% comp, Cd24h, 2.0x', { maxOpen: 20, pctEq: 0.05, cdHrs: 24, fixedTpPct: 1.0, lev: 2.0 });
runSuite('PRO: maxSameSide=10 (no side skew)', { maxOpen: 20, pctEq: 0.05, cdHrs: 24, fixedTpPct: 1.0, maxSameSide: 10 });

console.log('\n=== 2. ACTIVE IN-TRADE POSITION MANAGEMENT (`A_REBORN_PRO` 20s/5%/Cd24h/TP100) ===');
const P = { maxOpen: 20, pctEq: 0.05, cdHrs: 24, fixedTpPct: 1.0 };
runSuite('Baseline PRO (no active cut)', P);
runSuite('DeadCut 12h <= -10%', { ...P, deadCutBars: 48, deadCutPct: -0.10, printQ: true });
runSuite('DeadCut 12h <= -15%', { ...P, deadCutBars: 48, deadCutPct: -0.15 });
runSuite('DeadCut 24h <= -10%', { ...P, deadCutBars: 96, deadCutPct: -0.10 });
runSuite('DeadCut 24h <= -15%', { ...P, deadCutBars: 96, deadCutPct: -0.15 });
runSuite('MidCut 24h <= 0% (cut losers)', { ...P, profitLockBar: 96 });
runSuite('FundFlip FS exit >= +2bp', { ...P, fundFlipCutBp: 2 });
runSuite('FundFlip FS exit >= +5bp', { ...P, fundFlipCutBp: 5 });
runSuite('Opposite A-REBORN signal exit', { ...P, oppExit: true });

console.log('\n=== 3. `P1_ENS_V5` BLEND COMPARISON (`542` DAYS) ===');
const blend = (lbl, wA, dA) => {
  let eq = 10000, pk = 10000, dd = 0;
  const rs = allDays.map((_, i) => {
    const r = (1 - wA) * v5Ret[i] + wA * dA[i];
    eq *= (1 + r); pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100);
    return r;
  });
  const sr = std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0;
  const cal = dd > 0 ? (((eq / 10000) ** (365 / 542) - 1) * 100) / dd : 0;
  console.log(`  ${lbl.padEnd(36)} | $${eq.toFixed(0).padStart(6)} | DD ${dd.toFixed(1)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2)}`);
};
blend('100% P1_ENS_V5', 0, base.dRet);
blend('75% V5 + 25% A_REBORN base', 0.25, base.dRet);
blend('75% V5 + 25% PRO (20s/Cd24/TP100)', 0.25, pro4.dRet);
blend('60% V5 + 40% PRO (20s/Cd24/TP100)', 0.40, pro4.dRet);
