/**
 * PHASE 65B — DESTRUCTION AUDIT OF:
 *   1. `SL=8x cap50%` vs `SL=6x cap35%` (is SL8/cap50 a real edge or 2 lucky saved trades?)
 *   2. `10%×10s (<=1.0x)` & `12.5%×8s (<=1.0x)` & `5%×20s (<=1.0x)` & `20s + CAP-TP`
 *      -> `10,000`-path `7d`-block bootstrap (`P5/P50/P95/DD P95/P99`), `EX-3C/EX-5C/EX-10C`,
 *         `Drop 25% >+20% winners`, `Coin-Hash 50/50`, `TORT`, `BRUTAL`, `GAP +5% / +10%`, `LAG +1h`
 *   3. `V5 + PRO` IDLE-CASH STACK — EXPOSE TRUE PEAK GROSS, WORST DAY, & BORROW COST (0.04%/d)!
 *      Compare:
 *        - `100% V5` (`1.0x`)
 *        - `75% V5 + 25% PRO` (`<=1.0x` strict)
 *        - `50% V5 + 50% PRO` (`<=1.0x` strict)
 *        - `100% V5 + 100% PRO (5%×20s)` (`<=2.0x` peak cross, **8% avg**! Charge `10% APR` borrow!)
 *        - `100% V5 + 100% PRO (10%×10s)` (`<=2.0x` peak cross, **11% avg**! Charge `10% APR` borrow!)
 *        - `50% V5 + 50% PRO-10%s` (`<=1.0x` strict! Zero borrow!)
 *        - `70% V5 + 30% PRO-10%s` (`<=1.0x` strict! Zero borrow!)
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

function simLeg(ev, { bars = 192, startBar = 0, slAtr = 6, slCapPct = 0.35, tpLongCapPct = 1.0, stopSlipPct = 0.20, feeRtPct = 0.12, extraSlGapPct = 0 } = {}) {
  if (!ev.fwd || ev.fwd.length <= startBar + 2) return null;
  const entry = startBar === 0 ? ev.nextOpen : ev.fwd[startBar][0]; if (!(entry > 0)) return null;
  const isShort = ev.dir === 'SHORT';
  const atr = ev.atr || entry * 0.015;
  const dist = Math.min(entry * slCapPct, Math.max(entry * 0.02, atr * slAtr));
  const sl = isShort ? entry + dist : entry - dist;
  const tp = (!isShort && tpLongCapPct > 0) ? entry * (1 + tpLongCapPct) : 0;
  let xp = entry, cf = 0, ei = startBar, reason = 'TIME';
  const lim = Math.min(startBar + bars, ev.fwd.length);
  const path = [];
  for (let f = startBar; f < lim; f++) {
    const [o, h, l, c, bf] = ev.fwd[f]; cf += bf;
    if (isShort ? h >= sl : l <= sl) {
      const base = isShort ? Math.max(sl, o) : Math.min(sl, o);
      const slip = (stopSlipPct + extraSlGapPct) / 100;
      xp = isShort ? base * (1 + slip) : base * (1 - slip);
      reason = 'SL'; ei = f;
      const g = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100;
      const rNet = g + (isShort ? cf * 100 : -cf * 100) - feeRtPct;
      path.push({ c: rNet, w: rNet });
      break;
    }
    if (tp > 0 && h >= tp) {
      xp = tp; reason = 'TP'; ei = f;
      const g = ((tp - entry) / entry) * 100;
      const rNet = g - cf * 100 - Math.max(0.04, feeRtPct - 0.03);
      path.push({ c: rNet, w: rNet });
      break;
    }
    const gCl = (isShort ? (entry - c) / entry : (c - entry) / entry) * 100;
    const gW = (isShort ? (entry - h) / entry : (l - entry) / entry) * 100;
    const fAcc = isShort ? cf * 100 : -cf * 100;
    path.push({ c: gCl + fAcc - feeRtPct * 0.5, w: gW + fAcc - feeRtPct * 0.5 });
    if (f === lim - 1) { xp = c; ei = f; }
  }
  const g = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100;
  const r = g + (isShort ? cf * 100 : -cf * 100) - (reason === 'TP' ? Math.max(0.04, feeRtPct - 0.03) : feeRtPct);
  return { r, exitTs: ev.ts + (ei + 1) * BAR_MS, path, reason };
}

function run(label, { maxOpen = 20, pctEq = 0.05, cdHrs = 24, lev = 1.0, slAtr = 6, slCapPct = 0.35, startBar = 0, feeRtPct = 0.12, stopSlipPct = 0.20, extraSlGapPct = 0, symPred = null, dropFrac = 0, dropSeed = 0, quiet = false } = {}) {
  let eq = 1000, open = [], act = new Set(), cd = new Map(), trades = [], liqs = 0;
  let rng = (dropSeed || 1) >>> 0; const rand = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
  const flush = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { eq += open[i].pnl; if (cdHrs > 0) cd.set(open[i].sym, open[i].exitTs + cdHrs * HOUR_MS); act.delete(open[i].sym); open.splice(i, 1); } };
  for (const ev of events) {
    flush(ev.ts);
    if (!((ev.code === 'FLIP_SHORT' && ev.fundRate < 0) || (ev.code === 'CAPITULATION_FLIP' && ev.oiChg4h < 0))) continue;
    if (symPred && !symPred(ev.sym)) continue;
    if (act.has(ev.sym) || (cdHrs > 0 && (cd.get(ev.sym) || 0) > ev.ts) || open.length >= maxOpen) continue;
    const m = eq * pctEq, used = open.reduce((s, o) => s + o.m, 0);
    if (m < 10 || eq - used < m) continue;
    const out = simLeg(ev, { startBar, slAtr, slCapPct, feeRtPct, stopSlipPct, extraSlGapPct }); if (!out) continue;
    if (dropFrac > 0 && out.r > 20 && rand() < dropFrac) continue;
    const not = m * lev; let pnl = not * (out.r / 100); if (pnl <= -m) { pnl = -m; liqs++; }
    const tr = { sym: ev.sym, day: new Date(ev.ts).toISOString().slice(0, 10), ts: ev.ts, exitTs: out.exitTs, m, not, pnl, r: out.r, reason: out.reason, path: out.path };
    act.add(ev.sym); open.push(tr); trades.push(tr);
  }
  flush(1e15);
  const nB = Math.ceil((T1 - T0) / BAR_MS) + 2;
  const realDiff = new Float64Array(nB + 2), mtmCl = new Float64Array(nB), mtmW = new Float64Array(nB), dep = new Float64Array(nB);
  for (const t of trades) {
    const s = Math.max(0, Math.floor((t.ts - T0) / BAR_MS)), e = Math.min(nB - 1, s + t.path.length - 1);
    for (let k = 0; k < t.path.length - 1; k++) { const b = s + k; if (b >= nB) break; mtmCl[b] += Math.max(-t.m, t.not * (t.path[k].c / 100)); mtmW[b] += Math.max(-t.m, t.not * (t.path[k].w / 100)); dep[b] += t.not; }
    realDiff[Math.min(nB, e)] += t.pnl;
  }
  let rr = 1000, pkW = 1000, ddW = 0, prevEq = 1000, lastD = -1, pkG = 0, sumG = 0;
  const dRet = new Array(N_DAYS).fill(0), dGross = new Array(N_DAYS).fill(0);
  for (let b = 0; b < nB; b++) {
    rr += realDiff[b]; const eW = rr + mtmW[b], eC = rr + mtmCl[b];
    if (eW > pkW) pkW = eW; ddW = Math.max(ddW, (pkW - eW) / pkW * 100);
    const gf = eC > 0 ? dep[b] / eC : 0; pkG = Math.max(pkG, gf); sumG += gf;
    const di = Math.floor((b * BAR_MS) / DAY_MS);
    if (di >= 0 && di < N_DAYS && di !== lastD && b % 96 === 95) { dRet[di] = prevEq > 0 ? (eC - prevEq) / prevEq : 0; dGross[di] = gf; prevEq = eC; lastD = di; }
  }
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const cal = ddW > 0 ? (((eq / 1000) ** (365 / N_DAYS) - 1) * 100) / ddW : 0;
  const byC = new Map(); for (const t of trades) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex5C = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  if (!quiet) {
    console.log(`${label.padEnd(36)} | $${eq.toFixed(0).padStart(6)} | MTM-W ${ddW.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2).padStart(5)} | tr=${trades.length} liq=${liqs} pkG=${pkG.toFixed(2)}x | ex5C $${ex5C.toFixed(0).padStart(5)}`);
  }
  return { eq, ddW, sr, cal, dRet, dGross, trades, liqs, avgG: sumG / nB, pkG };
}

// 1. Diff SL6/cap35 vs SL8/cap50 directly trade-by-trade!
console.log('=== 1. EXACT DIFF: `SL=6x cap35%` vs `SL=8x cap50%` (HOW MANY TRADES CHANGED?) ===');
const p6 = run('PRO 5%×20s SL6/cap35', { slAtr: 6, slCapPct: 0.35 });
const p8 = run('PRO 5%×20s SL8/cap50', { slAtr: 8, slCapPct: 0.50 });
const m6 = new Map(p6.trades.map((t) => [`${t.sym}:${t.ts}`, t]));
const m8 = new Map(p8.trades.map((t) => [`${t.sym}:${t.ts}`, t]));
const diffs = [];
for (const [k, t8] of m8) { const t6 = m6.get(k); if (t6 && Math.abs(t8.r - t6.r) > 0.5) diffs.push({ k, r6: t6.r, re6: t6.reason, r8: t8.r, re8: t8.reason, d: t8.r - t6.r }); }
console.log(`  Trades materially different (|dr|>0.5%): ${diffs.length}`);
for (const x of diffs.sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 12)) {
  console.log(`    ${x.k.padEnd(26)} | SL6 ${x.re6.padEnd(4)} ${x.r6.toFixed(1).padStart(6)}% -> SL8 ${x.re8.padEnd(4)} ${x.r8.toFixed(1).padStart(6)}% | diff ${x.d >= 0 ? '+' : ''}${x.d.toFixed(1)}%`);
}
run('PRO 5%×20s SL8/cap50 TORT', { slAtr: 8, slCapPct: 0.50, feeRtPct: 0.25, stopSlipPct: 0.45 });
run('PRO 5%×20s SL8/cap50 GAP+10%', { slAtr: 8, slCapPct: 0.50, feeRtPct: 0.50, stopSlipPct: 0.50, extraSlGapPct: 10 });
run('PRO 5%×20s SL8/cap50 LAG+1h', { slAtr: 8, slCapPct: 0.50, startBar: 4 });
const hFn = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h & 1) === 0; };
run('PRO 5%×20s SL8/cap50 CoinHash A', { slAtr: 8, slCapPct: 0.50, symPred: (s) => hFn(s) });
run('PRO 5%×20s SL8/cap50 CoinHash B', { slAtr: 8, slCapPct: 0.50, symPred: (s) => !hFn(s) });

console.log('\n=== 2. `10%×10s` vs `5%×20s` (SL8/cap50!) — BOOTSTRAP & TORTURE ===');
const p10_6 = run('10%×10s SL6/cap35 (<=1.0x)', { pctEq: 0.10, maxOpen: 10, slAtr: 6, slCapPct: 0.35 });
const p10_8 = run('10%×10s SL8/cap50 (<=1.0x)', { pctEq: 0.10, maxOpen: 10, slAtr: 8, slCapPct: 0.50 });
run('10%×10s SL8/cap50 TORT', { pctEq: 0.10, maxOpen: 10, slAtr: 8, slCapPct: 0.50, feeRtPct: 0.25, stopSlipPct: 0.45 });
run('10%×10s SL8/cap50 BRUTAL', { pctEq: 0.10, maxOpen: 10, slAtr: 8, slCapPct: 0.50, feeRtPct: 0.35, stopSlipPct: 0.70 });
run('10%×10s SL8/cap50 GAP+10%', { pctEq: 0.10, maxOpen: 10, slAtr: 8, slCapPct: 0.50, feeRtPct: 0.50, stopSlipPct: 0.50, extraSlGapPct: 10 });
run('10%×10s SL8/cap50 LAG+1h', { pctEq: 0.10, maxOpen: 10, slAtr: 8, slCapPct: 0.50, startBar: 4 });
run('12.5%×8s SL8/cap50 (<=1.0x)', { pctEq: 0.125, maxOpen: 8, slAtr: 8, slCapPct: 0.50 });
const p20_15 = run('5%×20s 1.5x SL8/cap50', { pctEq: 0.05, maxOpen: 20, lev: 1.5, slAtr: 8, slCapPct: 0.50 });
run('5%×20s 1.5x SL8/cap50 GAP+10%', { pctEq: 0.05, maxOpen: 20, lev: 1.5, slAtr: 8, slCapPct: 0.50, feeRtPct: 0.50, stopSlipPct: 0.50, extraSlGapPct: 10 });

for (const [nm, obj] of [['5%×20s SL6/35', p6], ['5%×20s SL8/50', p8], ['10%×10s SL6/35', p10_6], ['10%×10s SL8/50', p10_8]]) {
  let rng = 99991; const rnd = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
  const eqs = new Float64Array(10000), dds = new Float64Array(10000);
  for (let i = 0; i < 10000; i++) {
    let e = 1000, pk = 1000, mdd = 0;
    for (let t = 0; t < N_DAYS; ) {
      const s = Math.floor(rnd() * (N_DAYS - 7));
      for (let k = 0; k < 7 && t < N_DAYS; k++, t++) { e *= (1 + obj.dRet[s + k]); pk = Math.max(pk, e); mdd = Math.max(mdd, (pk - e) / pk * 100); }
    }
    eqs[i] = e; dds[i] = mdd;
  }
  console.log(`  Boot10k ${nm.padEnd(16)}: P5=$${pct(eqs,0.05).toFixed(0)} P50=$${pct(eqs,0.50).toFixed(0)} P95=$${pct(eqs,0.95).toFixed(0)} | DD P50=${pct(dds,0.50).toFixed(1)}% P95=${pct(dds,0.95).toFixed(1)}% P99=${pct(dds,0.99).toFixed(1)}% | P(loss)=${(Array.from(eqs).filter(x=>x<1000).length/100).toFixed(2)}%`);
}

console.log('\n=== 3. `V5` + `A_REBORN_PRO` STACK — TRUE BORROW COST (10% APR) & PEAK GROSS AUDIT ===');
const stackAudit = (lbl, wV5, wP, pObj, borrowApr = 0.10) => {
  let e = 10000, pk = 10000, dd = 0, pkGross = 0, sumGross = 0, worstDay = 0, worstDayDate = '';
  const rs = allDays.map((d, i) => {
    const gross = wV5 * 1.0 + wP * pObj.dGross[i]; // conservative V5=1.0x always!
    pkGross = Math.max(pkGross, gross); sumGross += gross;
    const excess = Math.max(0, gross - 1.0);
    const borrowCost = excess * (borrowApr / 365);
    const r = wV5 * v5Ret[i] + wP * pObj.dRet[i] - borrowCost;
    if (r < worstDay) { worstDay = r; worstDayDate = d; }
    e *= (1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100);
    return r;
  });
  const cagr = ((e / 10000) ** (365 / N_DAYS) - 1) * 100;
  const sr = (mean(rs) / std(rs)) * Math.sqrt(365);
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | CAGR ${cagr.toFixed(0).padStart(4)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${(cagr/dd).toFixed(2).padStart(5)} | avgG ${(sumGross/N_DAYS).toFixed(2)}x pkG ${pkGross.toFixed(2)}x | worst ${(worstDay*100).toFixed(2)}% (${worstDayDate})`);
};
stackAudit('100% V5 (strict <=1.0x)', 1.0, 0.0, p6);
stackAudit('50% V5 + 50% PRO-10%s (<=1.0x)', 0.50, 0.50, p10_6);
stackAudit('60% V5 + 40% PRO-10%s (<=1.0x)', 0.60, 0.40, p10_6);
stackAudit('70% V5 + 30% PRO-10%s (<=1.0x)', 0.70, 0.30, p10_6);
stackAudit('50% V5 + 50% PRO-10%s-SL8 (<=1.0x)', 0.50, 0.50, p10_8);
stackAudit('100% V5 + 100% PRO-5%s (cross, 10%APR)', 1.0, 1.0, p6);
stackAudit('100% V5 + 100% PRO-10%s (cross,10%APR)', 1.0, 1.0, p10_6);
stackAudit('100% V5 + 100% PRO-10%s-SL8 (cross)', 1.0, 1.0, p10_8);
