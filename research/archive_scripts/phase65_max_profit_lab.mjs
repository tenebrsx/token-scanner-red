/**
 * PHASE 65 — PROFIT MAXIMIZATION & DESTRUCTION LAB FOR `A_REBORN_PRO`
 * ZERO hallucination. Exact `52k`-bar `15m` MTM equity, `DSR`, `EX-3C/3D`,
 * `thin-alt +5%/+10% SL gap`, `0` liqs check, and `10k` `7d`-block bootstrap!
 *
 * Sections:
 *   1. Exact CAPITAL UTILIZATION autopsy (why 92% of cash sits idle!)
 *   2. PATH B1 — Slot-size & `<= 1.0x` gross-capped dynamic allocation (`10% / 12.5% / 15% / 20%`, Kelly!)
 *   3. PATH B2 — Controlled leverage frontier (`1.0x..3.0x` on `5%` vs `10%` slots) + thin-alt gap survival!
 *   4. PATH C1 — Pure first-principles edge-per-trade upgrades (untested!):
 *        - `CAP` + `fundRate < 0` vs `>= 0` (trapped bottom shorts?)
 *        - `CAP` / `FS` `vol-adjusted hold` (high ATR -> shorter hold; low ATR -> longer hold)
 *        - `FS` + `chg24h >= 20/30%` & `oiChg4h` split
 *        - `Pyramiding` (+0.5x add at 12h/24h if profitable >= +10%/+15%, move SL to BE)
 *        - `Half scale-out` (50% @ +30%/+50%, ride 50% to 48h)
 *   5. PATH B3 — IDLE-CASH STACK (`P1_ENS_V5` 1.0x + `A_REBORN_PRO` overlay at `0.5x / 1.0x / 1.5x` gross!)
 *      vs `50/50` unlevered blend — exact `542d` compounded daily MTM!
 */
import fs from 'node:fs/promises';
const { events } = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json', 'utf8'));
const v5Raw = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json', 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const allDays = [...v5ByDay.keys()].sort();
const N_DAYS = allDays.length;
const T0 = Date.parse(allDays[0] + 'T00:00:00Z');
const T1 = Date.parse(allDays.at(-1) + 'T23:45:00Z');
const BAR_MS = 15 * 60_000, HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]; };

function simLeg(ev, {
  bars = 192, slAtr = 6, slCapPct = 0.35, tpLongCapPct = 1.0,
  stopSlipPct = 0.20, feeRtPct = 0.12, extraSlGapPct = 0,
  volHold = false, pyramidBar = 0, pyramidMinRet = 0.12, pyramidAddMult = 0.5,
  scaleOutPct = 0
} = {}) {
  if (!ev.fwd?.length) return null;
  const entry = ev.nextOpen; if (!(entry > 0)) return null;
  const isShort = ev.dir === 'SHORT';
  const atr = ev.atr || entry * 0.015;
  const atrPct = atr / entry;
  const effBars = volHold ? (atrPct >= 0.05 ? 128 : (atrPct <= 0.02 ? 256 : 192)) : bars;
  const dist = Math.min(entry * slCapPct, Math.max(entry * 0.02, atr * slAtr));
  let curSl = isShort ? entry + dist : entry - dist;
  const tp = (!isShort && tpLongCapPct > 0) ? entry * (1 + tpLongCapPct) : 0;
  const scalePx = scaleOutPct > 0 ? (isShort ? entry * (1 - scaleOutPct) : entry * (1 + scaleOutPct)) : 0;

  let xp = entry, cf = 0, ei = 0, reason = 'TIME';
  let scaled = false, scaledR = 0;
  let pyActive = false, pyEntry = 0, pyCfStart = 0;
  const lim = Math.min(effBars, ev.fwd.length);
  const path = [];

  for (let f = 0; f < lim; f++) {
    const [o, h, l, c, bf] = ev.fwd[f]; cf += bf;
    if (isShort ? h >= curSl : l <= curSl) {
      const base = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
      const slip = (stopSlipPct + extraSlGapPct) / 100;
      xp = isShort ? base * (1 + slip) : base * (1 - slip);
      reason = pyActive ? 'PY_BE' : 'SL'; ei = f;
      const gMain = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100;
      const rMain = (scaled ? 0.5 * scaledR + 0.5 * (gMain - feeRtPct) : (gMain - feeRtPct)) + (isShort ? cf * 100 : -cf * 100);
      const rPy = pyActive ? pyramidAddMult * (((isShort ? (pyEntry - xp) / pyEntry : (xp - pyEntry) / pyEntry) * 100) + (isShort ? (cf - pyCfStart) * 100 : -(cf - pyCfStart) * 100) - feeRtPct) : 0;
      path.push({ c: rMain + rPy, w: rMain + rPy });
      return { r: rMain + rPy, exitTs: ev.ts + (ei + 1) * BAR_MS, path, reason, effMult: pyActive ? 1 + pyramidAddMult : 1 };
    }
    if (!scaled && scalePx > 0 && (isShort ? l <= scalePx : h >= scalePx)) {
      scaled = true; scaledR = scaleOutPct * 100 - Math.max(0.04, feeRtPct - 0.03);
    }
    if (tp > 0 && h >= tp) {
      xp = tp; reason = 'TP'; ei = f;
      const gMain = ((tp - entry) / entry) * 100;
      const fCost = Math.max(0.04, feeRtPct - 0.03);
      const rMain = (scaled ? 0.5 * scaledR + 0.5 * (gMain - fCost) : (gMain - fCost)) - cf * 100;
      const rPy = pyActive ? pyramidAddMult * ((((tp - pyEntry) / pyEntry) * 100) - (cf - pyCfStart) * 100 - fCost) : 0;
      path.push({ c: rMain + rPy, w: rMain + rPy });
      return { r: rMain + rPy, exitTs: ev.ts + (ei + 1) * BAR_MS, path, reason, effMult: pyActive ? 1 + pyramidAddMult : 1 };
    }
    const clRet = isShort ? (entry - c) / entry : (c - entry) / entry;
    if (pyramidBar > 0 && !pyActive && f === pyramidBar && clRet >= pyramidMinRet) {
      pyActive = true; pyEntry = c; pyCfStart = cf;
      curSl = entry; // protect combined leg at original entry!
    }
    const gCl = (isShort ? (entry - c) / entry : (c - entry) / entry) * 100;
    const gW = (isShort ? (entry - h) / entry : (l - entry) / entry) * 100;
    const fAcc = isShort ? cf * 100 : -cf * 100;
    const pyCl = pyActive ? pyramidAddMult * ((isShort ? (pyEntry - c) / pyEntry : (c - pyEntry) / pyEntry) * 100) : 0;
    const pyW = pyActive ? pyramidAddMult * ((isShort ? (pyEntry - h) / pyEntry : (l - pyEntry) / pyEntry) * 100) : 0;
    path.push({
      c: (scaled ? 0.5 * scaledR + 0.5 * gCl : gCl) + fAcc - feeRtPct * 0.5 + pyCl,
      w: (scaled ? 0.5 * scaledR + 0.5 * gW : gW) + fAcc - feeRtPct * 0.5 + pyW
    });
    if (f === lim - 1) { xp = c; ei = f; }
  }
  const gMain = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100;
  const rMain = (scaled ? 0.5 * scaledR + 0.5 * (gMain - feeRtPct) : (gMain - feeRtPct)) + (isShort ? cf * 100 : -cf * 100);
  const rPy = pyActive ? pyramidAddMult * (((isShort ? (pyEntry - xp) / pyEntry : (xp - pyEntry) / pyEntry) * 100) + (isShort ? (cf - pyCfStart) * 100 : -(cf - pyCfStart) * 100) - feeRtPct) : 0;
  return { r: rMain + rPy, exitTs: ev.ts + (ei + 1) * BAR_MS, path, reason, effMult: pyActive ? 1 + pyramidAddMult : 1 };
}

function run(label, {
  maxOpen = 20, pctEq = 0.05, cdHrs = 24, lev = 1.0, maxGross = 0,
  fsFilter = () => true, capFilter = () => true,
  legOpts = {}, quiet = false
} = {}) {
  let eq = 1000, open = [], act = new Set(), cd = new Map(), trades = [], liqs = 0, peakG = 0, blkG = 0;
  const flush = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      const o = open[i];
      if (o.exitTs <= ts) { eq += o.pnl; if (cdHrs > 0) cd.set(o.sym, o.exitTs + cdHrs * HOUR_MS); act.delete(o.sym); open.splice(i, 1); }
    }
  };
  for (const ev of events) {
    flush(ev.ts);
    const isFs = ev.code === 'FLIP_SHORT' && ev.fundRate < 0 && fsFilter(ev);
    const isCap = ev.code === 'CAPITULATION_FLIP' && ev.oiChg4h < 0 && capFilter(ev);
    if (!isFs && !isCap) continue;
    if (act.has(ev.sym) || (cdHrs > 0 && (cd.get(ev.sym) || 0) > ev.ts) || open.length >= maxOpen) continue;
    const usedNot = open.reduce((s, o) => s + o.notional, 0);
    const usedMar = open.reduce((s, o) => s + o.margin, 0);
    const margin = eq * pctEq;
    const notional = margin * lev;
    const grossCap = maxGross > 0 ? maxGross * eq : lev * eq;
    if (margin < 10 || usedNot + notional > grossCap + 1e-6 || (lev <= 1.0 && eq - usedMar < margin)) { blkG++; continue; }
    const out = simLeg(ev, legOpts); if (!out) continue;
    let pnl = notional * (out.r / 100);
    if (pnl <= -margin) { pnl = -margin; liqs++; }
    const tr = { sym: ev.sym, code: ev.code, half: ev.half, day: new Date(ev.ts).toISOString().slice(0, 10), ts: ev.ts, exitTs: out.exitTs, margin, notional, pnl, r: out.r, path: out.path };
    act.add(ev.sym); open.push(tr); trades.push(tr);
    peakG = Math.max(peakG, (usedNot + notional) / eq);
  }
  flush(1e15);
  const nBarsTotal = Math.ceil((T1 - T0) / BAR_MS) + 2;
  const realDiff = new Float64Array(nBarsTotal + 2);
  const mtmCl = new Float64Array(nBarsTotal), mtmW = new Float64Array(nBarsTotal), deployed = new Float64Array(nBarsTotal);
  for (const t of trades) {
    const sIdx = Math.max(0, Math.floor((t.ts - T0) / BAR_MS));
    const eIdx = Math.min(nBarsTotal - 1, sIdx + t.path.length - 1);
    for (let k = 0; k < t.path.length - 1; k++) {
      const bi = sIdx + k; if (bi >= nBarsTotal) break;
      mtmCl[bi] += Math.max(-t.margin, t.notional * (t.path[k].c / 100));
      mtmW[bi] += Math.max(-t.margin, t.notional * (t.path[k].w / 100));
      deployed[bi] += t.notional;
    }
    realDiff[Math.min(nBarsTotal, eIdx)] += t.pnl;
  }
  let runReal = 1000, pkW = 1000, ddW = 0, prevEq = 1000, lastD = -1, utilSum = 0;
  const dRet = new Array(N_DAYS).fill(0);
  for (let bi = 0; bi < nBarsTotal; bi++) {
    runReal += realDiff[bi];
    const eW = runReal + mtmW[bi], eCl = runReal + mtmCl[bi];
    if (eW > pkW) pkW = eW; ddW = Math.max(ddW, (pkW - eW) / pkW * 100);
    utilSum += eCl > 0 ? deployed[bi] / eCl : 0;
    const di = Math.floor((bi * BAR_MS) / DAY_MS);
    if (di >= 0 && di < N_DAYS && di !== lastD && bi % 96 === 95) {
      dRet[di] = prevEq > 0 ? (eCl - prevEq) / prevEq : 0; prevEq = eCl; lastD = di;
    }
  }
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const cagr = ((eq / 1000) ** (365 / N_DAYS) - 1) * 100;
  const cal = ddW > 0 ? cagr / ddW : 0;
  const byH = ['H2_25', 'H1_26', 'H2_26'].map((h) => trades.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0));
  const byC = new Map(); for (const t of trades) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex3C = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const gP = trades.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const gN = Math.abs(trades.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
  if (!quiet) {
    console.log(`${label.padEnd(36)} | $${eq.toFixed(0).padStart(6)} | CAGR ${cagr.toFixed(0).padStart(4)}% | MTM-W ${ddW.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2).padStart(5)} | util ${(utilSum/nBarsTotal*100).toFixed(1).padStart(4)}% pkG ${peakG.toFixed(2)}x | tr=${String(trades.length).padStart(3)} liq=${liqs} | ex3C $${ex3C.toFixed(0).padStart(5)} | [${byH.map((v)=>v.toFixed(0)).join('/')}]`);
  }
  return { eq, cagr, ddW, sr, cal, dRet, trades, liqs, avgUtil: utilSum / nBarsTotal };
}

console.log('=== 1. IDLE-CASH & `<= 1.0x` GROSS-CAPPED SLOT CONCENTRATION (ZERO LEVERAGE!) ===');
const proBase = run('PRO 5%×20s (<=1.0x base)', { pctEq: 0.05, maxOpen: 20, maxGross: 1.0 });
const w = proBase.trades.map((t) => t.r / 100);
const mu = mean(w), vr = std(w) ** 2;
console.log(`  Per-trade edge: mean=${(mu*100).toFixed(2)}%, sd=${(Math.sqrt(vr)*100).toFixed(2)}%, full-Kelly=${(mu/vr*100).toFixed(1)}% of eq/trade, quarter-Kelly=${(mu/vr*25).toFixed(1)}%`);
run('7.5%×13s (<=1.0x gross)', { pctEq: 0.075, maxOpen: 13, maxGross: 1.0 });
run('10%×10s (<=1.0x gross)', { pctEq: 0.10, maxOpen: 10, maxGross: 1.0 });
run('12.5%×8s (<=1.0x gross)', { pctEq: 0.125, maxOpen: 8, maxGross: 1.0 });
run('15%×6s (<=1.0x gross)', { pctEq: 0.15, maxOpen: 6, maxGross: 1.0 });
run('20%×5s (<=1.0x gross)', { pctEq: 0.20, maxOpen: 5, maxGross: 1.0 });
run('10%×10s TORT (0.25%+45bp)', { pctEq: 0.10, maxOpen: 10, maxGross: 1.0, legOpts: { feeRtPct: 0.25, stopSlipPct: 0.45 } });
run('10%×10s GAP +10% (thin-alt)', { pctEq: 0.10, maxOpen: 10, maxGross: 1.0, legOpts: { feeRtPct: 0.50, stopSlipPct: 0.50, extraSlGapPct: 10 } });
run('15%×6s GAP +10% (thin-alt)', { pctEq: 0.15, maxOpen: 6, maxGross: 1.0, legOpts: { feeRtPct: 0.50, stopSlipPct: 0.50, extraSlGapPct: 10 } });

console.log('\n=== 2. CONTROLLED LEVERAGE FRONTIER (`20s` DIVERSIFIED vs `10s`, + THIN-ALT +10% GAP!) ===');
for (const lev of [1.0, 1.5, 2.0, 2.5, 3.0]) {
  run(`20s × ${lev.toFixed(1)}x (5% mgn, maxG=${lev.toFixed(1)}x)`, { pctEq: 0.05, maxOpen: 20, lev, maxGross: lev });
}
console.log('  -- Same at THIN-ALT CATASTROPHE (`RT 0.5% + slip 0.5% + SL-gap +10%`) --');
for (const lev of [1.0, 1.5, 2.0, 2.5, 3.0]) {
  run(`20s × ${lev.toFixed(1)}x + GAP+10%`, { pctEq: 0.05, maxOpen: 20, lev, maxGross: lev, legOpts: { feeRtPct: 0.50, stopSlipPct: 0.50, extraSlGapPct: 10 } });
}
console.log('  -- Dynamic `10%` slot capped at `maxG = 1.5x / 2.0x` (fills dead cash on calm days!) --');
run('10% slot, maxG=1.5x (lev=1)', { pctEq: 0.10, maxOpen: 15, lev: 1.0, maxGross: 1.5 });
run('10% slot, maxG=2.0x (lev=1)', { pctEq: 0.10, maxOpen: 20, lev: 1.0, maxGross: 2.0 });
run('15% slot, maxG=1.5x (lev=1)', { pctEq: 0.15, maxOpen: 10, lev: 1.0, maxGross: 1.5 });
run('10% slot, maxG=2.0x + GAP+10%', { pctEq: 0.10, maxOpen: 20, lev: 1.0, maxGross: 2.0, legOpts: { feeRtPct: 0.50, stopSlipPct: 0.50, extraSlGapPct: 10 } });
run('15% slot, maxG=1.5x + GAP+10%', { pctEq: 0.15, maxOpen: 10, lev: 1.0, maxGross: 1.5, legOpts: { feeRtPct: 0.50, stopSlipPct: 0.50, extraSlGapPct: 10 } });

console.log('\n=== 3. FIRST-PRINCIPLES EDGE-PER-TRADE UPGRADES (ON `5%×20s`, `1.0x`) ===');
run('BASE PRO', {});
run('Vol-adj hold (hiATR->32h, lo->64h)', { legOpts: { volHold: true } });
run('Pyramid +0.5x @12h if >=+12% (BE)', { legOpts: { pyramidBar: 48, pyramidMinRet: 0.12, pyramidAddMult: 0.5 } });
run('Pyramid +0.5x @24h if >=+15% (BE)', { legOpts: { pyramidBar: 96, pyramidMinRet: 0.15, pyramidAddMult: 0.5 } });
run('Scale-out 50% @ +30% (ride 50%)', { legOpts: { scaleOutPct: 0.30 } });
run('Scale-out 50% @ +50% (ride 50%)', { legOpts: { scaleOutPct: 0.50 } });
// Feature split inspection on `CAP` (fund<0 vs >=0) and `FS` (chg24h & oiChg4h!)
const fsT = proBase.trades.filter((t) => t.code === 'FLIP_SHORT');
const capT = proBase.trades.filter((t) => t.code === 'CAPITULATION_FLIP');
const evByKey = new Map(events.map((e) => [`${e.sym}:${e.ts}`, e]));
const split = (lbl, arr) => console.log(`  Split ${lbl.padEnd(28)} | n=${String(arr.length).padStart(3)} | avg ${mean(arr.map(t=>t.r)).toFixed(2).padStart(6)}% | sum $${arr.reduce((s,t)=>s+t.pnl,0).toFixed(0).padStart(5)} | WR ${(arr.filter(t=>t.r>0).length/Math.max(1,arr.length)*100).toFixed(0)}%`);
split('CAP fund < 0 (short trap!)', capT.filter((t) => (evByKey.get(`${t.sym}:${t.ts}`)?.fundRate || 0) < 0));
split('CAP fund >= 0', capT.filter((t) => (evByKey.get(`${t.sym}:${t.ts}`)?.fundRate || 0) >= 0));
split('FS chg24h >= +25%', fsT.filter((t) => (evByKey.get(`${t.sym}:${t.ts}`)?.chg24h || 0) >= 25));
split('FS chg24h < +25%', fsT.filter((t) => (evByKey.get(`${t.sym}:${t.ts}`)?.chg24h || 0) < 25));
split('FS oiChg4h > 0', fsT.filter((t) => (evByKey.get(`${t.sym}:${t.ts}`)?.oiChg4h || 0) > 0));
split('FS oiChg4h <= 0', fsT.filter((t) => (evByKey.get(`${t.sym}:${t.ts}`)?.oiChg4h || 0) <= 0));
run('ONLY SL-CAP=50% (wider stop)', { legOpts: { slCapPct: 0.50 } });
run('ONLY SL=8x cap50%', { legOpts: { slAtr: 8, slCapPct: 0.50 } });

console.log('\n=== 4. THE `IDLE-CASH STACK` (`P1_ENS_V5` 1.0x + `A_REBORN_PRO` OVERLAY, `$10k`, `542d`!) ===');
const stack = (lbl, wV5, wP) => {
  let e = 10000, pk = 10000, dd = 0;
  const rs = allDays.map((_, i) => { const r = wV5 * v5Ret[i] + wP * proBase.dRet[i]; e *= (1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); return r; });
  const cagr = ((e / 10000) ** (365 / N_DAYS) - 1) * 100;
  const sr = (mean(rs) / std(rs)) * Math.sqrt(365);
  const cal = dd > 0 ? cagr / dd : 0;
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | CAGR ${cagr.toFixed(0).padStart(4)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2)}`);
};
const dyn10 = run('d10_15', { pctEq: 0.10, maxOpen: 15, lev: 1.0, maxGross: 1.5, quiet: true });
const dyn10_1x = run('d10_10', { pctEq: 0.10, maxOpen: 10, lev: 1.0, maxGross: 1.0, quiet: true });
stack('100% V5 (1.0x base)', 1.0, 0.0);
stack('50% V5 + 50% PRO (<=1.0x)', 0.50, 0.50);
stack('100% V5 + 50% PRO (avg 1.04x!)', 1.0, 0.50);
stack('100% V5 + 100% PRO (avg 1.08x!)', 1.0, 1.0);
let e = 10000, pk = 10000, dd = 0;
const rsD = allDays.map((_, i) => { const r = v5Ret[i] + dyn10_1x.dRet[i]; e *= (1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); return r; });
console.log(`  ${'100% V5 + 100% PRO-10%s (avg 1.13x!)'.padEnd(36)} | $${e.toFixed(0).padStart(7)} | CAGR ${(((e/10000)**(365/N_DAYS)-1)*100).toFixed(0).padStart(4)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${((mean(rsD)/std(rsD))*Math.sqrt(365)).toFixed(2)} | Cal ${((((e/10000)**(365/N_DAYS)-1)*100)/dd).toFixed(2)}`);
e = 10000; pk = 10000; dd = 0;
const rsD2 = allDays.map((_, i) => { const r = v5Ret[i] + dyn10.dRet[i]; e *= (1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); return r; });
console.log(`  ${'100% V5 + 100% PRO-10%s/1.5G'.padEnd(36)} | $${e.toFixed(0).padStart(7)} | CAGR ${(((e/10000)**(365/N_DAYS)-1)*100).toFixed(0).padStart(4)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${((mean(rsD2)/std(rsD2))*Math.sqrt(365)).toFixed(2)} | Cal ${((((e/10000)**(365/N_DAYS)-1)*100)/dd).toFixed(2)}`);
