/**
 * PHASE 69 — TEST `PHASE 68 PROBLEM 11` (`p = 0.002`, `3/3★`) PURE PHYSICS SIZERS & FILTERS
 *   - `FS48`: `atrPct` (`<2% / 2–4% / >=4%`) and `fundBps` (`[-5,0)` vs `[-20,0)`)
 *   - `CAP48`: `breadth` (`<20% / 20–40% / 40–60% / >=60%`) and `v5_rv20` (`<4% / 4–6% / 6–9% / >=9%`)
 *
 * STRICT `18M` (`52k`-bar MTM) + `H2_25 | H1_26 | H2_26` + `6Q` + `TORT` + `GAP+10%` + `EX-5C` + `CoinHash A/B`!
 * ZERO black-box ML, ZERO overfit thresholds!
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
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const QS = ['2025Q3', '2025Q4', '2026Q1', '2026Q2', '2026Q3', '2026Q4'];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const qKey = (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}Q${Math.floor(d.getUTCMonth() / 3) + 1}`; };

function simLeg(ev, { bars = 192, slAtr = 6, slCapPct = 0.35, tpLongCapPct = 1.0, feeRtPct = 0.12, stopSlipPct = 0.20, extraSlGapPct = 0 } = {}) {
  const entry = ev.nextOpen; if (!(entry > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT', atr = ev.atr || entry * 0.015;
  const dist = Math.min(entry * slCapPct, Math.max(entry * 0.02, atr * slAtr));
  const sl = isShort ? entry + dist : entry - dist;
  const tp = (!isShort && tpLongCapPct > 0) ? entry * (1 + tpLongCapPct) : 0;
  let xp = entry, cf = 0, ei = 0; const lim = Math.min(bars, ev.fwd.length); const path = [];
  for (let f = 0; f < lim; f++) {
    const [o, h, l, c, bf] = ev.fwd[f]; cf += bf;
    if (isShort ? h >= sl : l <= sl) {
      const base = isShort ? Math.max(sl, o) : Math.min(sl, o);
      xp = isShort ? base * (1 + (stopSlipPct + extraSlGapPct) / 100) : base * (1 - (stopSlipPct + extraSlGapPct) / 100);
      ei = f; const rNet = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100 + (isShort ? cf * 100 : -cf * 100) - feeRtPct;
      path.push({ c: rNet, w: rNet }); return { r: rNet, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
    }
    if (tp > 0 && h >= tp) {
      xp = tp; ei = f; const rNet = ((tp - entry) / entry) * 100 - cf * 100 - Math.max(0.04, feeRtPct - 0.03);
      path.push({ c: rNet, w: rNet }); return { r: rNet, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
    }
    const gCl = (isShort ? (entry - c) / entry : (c - entry) / entry) * 100;
    const gW = (isShort ? (entry - h) / entry : (l - entry) / entry) * 100;
    const fAcc = isShort ? cf * 100 : -cf * 100;
    path.push({ c: gCl + fAcc - feeRtPct * 0.5, w: gW + fAcc - feeRtPct * 0.5 });
    if (f === lim - 1) { xp = c; ei = f; }
  }
  const r = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100 + (isShort ? cf * 100 : -cf * 100) - feeRtPct;
  return { r, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
}

console.log('=== 1. PURE 1-VARIABLE MONOTONIC BUCKET CHECK (`3/3` HALVES?) ===');
const fsEvs = events.filter((e) => e.code === 'FLIP_SHORT' && e.fundRate < 0).map((e) => ({ e, o: simLeg(e, { tpLongCapPct: 0 }), atrPct: (e.atr || 0) / Math.max(1e-9, e.nextOpen) * 100 })).filter((x) => x.o);
console.log('-- FS48 (`fund < 0`) by `atrPct` --');
for (const [lbl, lo, hi] of [['< 2.0%', 0, 2], ['2.0-3.5%', 2, 3.5], ['3.5-6.0%', 3.5, 6], ['>= 6.0%', 6, 999]]) {
  const s = fsEvs.filter((x) => x.atrPct >= lo && x.atrPct < hi);
  const byH = HALVES.map((h) => { const a = s.filter((x) => x.e.half === h); return a.length ? `${mean(a.map(x=>x.o.r)).toFixed(1)}%` : '—'; });
  console.log(`  atrPct ${lbl.padEnd(10)} | n=${String(s.length).padStart(3)} | avg ${mean(s.map(x=>x.o.r)).toFixed(2).padStart(6)}% | WR ${(s.filter(x=>x.o.r>0).length/Math.max(1,s.length)*100).toFixed(0)}% | [${byH.join(' / ')}]`);
}
const capEvs = events.filter((e) => e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0).map((e) => ({ e, o: simLeg(e, { tpLongCapPct: 1.0 }) })).filter((x) => x.o);
console.log('-- CAP48 (`oi < 0`) by `breadth` --');
for (const [lbl, lo, hi] of [['< 15%', 0, 15], ['15-30%', 15, 30], ['30-55%', 30, 55], ['>= 55%', 55, 101]]) {
  const s = capEvs.filter((x) => x.e.breadth >= lo && x.e.breadth < hi);
  const byH = HALVES.map((h) => { const a = s.filter((x) => x.e.half === h); return a.length ? `${mean(a.map(x=>x.o.r)).toFixed(1)}%` : '—'; });
  console.log(`  breadth ${lbl.padEnd(9)} | n=${String(s.length).padStart(3)} | avg ${mean(s.map(x=>x.o.r)).toFixed(2).padStart(6)}% | WR ${(s.filter(x=>x.o.r>0).length/Math.max(1,s.length)*100).toFixed(0)}% | [${byH.join(' / ')}]`);
}
console.log('-- CAP48 (`oi < 0`) by `v5_rv20` --');
for (const [lbl, lo, hi] of [['< 4.5%', 0, 4.5], ['4.5-6.5%', 4.5, 6.5], ['6.5-9.5%', 6.5, 9.5], ['>= 9.5%', 9.5, 999]]) {
  const s = capEvs.filter((x) => Number.isFinite(x.e.v5?.rv20Pct) && x.e.v5.rv20Pct >= lo && x.e.v5.rv20Pct < hi);
  const byH = HALVES.map((h) => { const a = s.filter((x) => x.e.half === h); return a.length ? `${mean(a.map(x=>x.o.r)).toFixed(1)}%` : '—'; });
  console.log(`  v5_rv20 ${lbl.padEnd(9)} | n=${String(s.length).padStart(3)} | avg ${mean(s.map(x=>x.o.r)).toFixed(2).padStart(6)}% | WR ${(s.filter(x=>x.o.r>0).length/Math.max(1,s.length)*100).toFixed(0)}% | [${byH.join(' / ')}]`);
}

function run(lbl, { maxOpen = 10, pctEq = 0.10, multFn = () => 1.0, filterFn = () => true, feeRtPct = 0.12, stopSlipPct = 0.20, extraSlGapPct = 0, symPred = null, printQ = false } = {}) {
  let eq = 1000, open = [], act = new Set(), cd = new Map(), trades = [], liqs = 0;
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { eq += open[i].pnl; cd.set(open[i].sym, open[i].exitTs + 24 * HOUR_MS); act.delete(open[i].sym); open.splice(i, 1); } };
  for (const ev of events) {
    fl(ev.ts);
    const isFs = ev.code === 'FLIP_SHORT' && ev.fundRate < 0;
    const isCap = ev.code === 'CAPITULATION_FLIP' && ev.oiChg4h < 0;
    if ((!isFs && !isCap) || !filterFn(ev)) continue;
    if (symPred && !symPred(ev.sym)) continue;
    if (act.has(ev.sym) || (cd.get(ev.sym) || 0) > ev.ts || open.length >= maxOpen) continue;
    const mult = multFn(ev); if (mult <= 0) continue;
    const used = open.reduce((s, o) => s + o.m, 0);
    const m = Math.min(eq - used, eq * pctEq * mult);
    if (m < 10) continue;
    const o = simLeg(ev, { feeRtPct, stopSlipPct, extraSlGapPct }); if (!o) continue;
    let pnl = m * (o.r / 100); if (pnl <= -m) { pnl = -m; liqs++; }
    const tr = { sym: ev.sym, half: ev.half, q: qKey(ev.ts), ts: ev.ts, exitTs: o.exitTs, m, pnl, r: o.r, path: o.path };
    act.add(ev.sym); open.push(tr); trades.push(tr);
  }
  fl(1e15);
  const nB = Math.ceil((T1 - T0) / BAR_MS) + 2;
  const rd = new Float64Array(nB + 2), mw = new Float64Array(nB), mc = new Float64Array(nB);
  for (const t of trades) {
    const s = Math.max(0, Math.floor((t.ts - T0) / BAR_MS)), e = Math.min(nB - 1, s + t.path.length - 1);
    for (let k = 0; k < t.path.length - 1; k++) { const b = s + k; if (b >= nB) break; mc[b] += Math.max(-t.m, t.m * (t.path[k].c / 100)); mw[b] += Math.max(-t.m, t.m * (t.path[k].w / 100)); }
    rd[Math.min(nB, e)] += t.pnl;
  }
  let rr = 1000, pkW = 1000, ddW = 0, prevEq = 1000, lastD = -1;
  const dRet = new Array(N_DAYS).fill(0);
  for (let b = 0; b < nB; b++) {
    rr += rd[b]; const ew = rr + mw[b], ec = rr + mc[b];
    if (ew > pkW) pkW = ew; ddW = Math.max(ddW, (pkW - ew) / pkW * 100);
    const di = Math.floor((b * BAR_MS) / DAY_MS);
    if (di >= 0 && di < N_DAYS && di !== lastD && b % 96 === 95) { dRet[di] = prevEq > 0 ? (ec - prevEq) / prevEq : 0; prevEq = ec; lastD = di; }
  }
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const cal = ddW > 0 ? (((eq / 1000) ** (365 / N_DAYS) - 1) * 100) / ddW : 0;
  const byH = HALVES.map((h) => trades.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0));
  const byC = new Map(); for (const t of trades) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex5C = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  console.log(`${lbl.padEnd(36)} | $${eq.toFixed(0).padStart(6)} | MTM-W ${ddW.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2).padStart(5)} | tr=${String(trades.length).padStart(3)} | ex5C $${ex5C.toFixed(0).padStart(5)} | [${byH.map(v=>v.toFixed(0)).join('/')}]`);
  if (printQ) console.log('   Q:', QS.map((q) => `${q}:$${trades.filter((t) => t.q === q).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join(' | '));
}

const atrP = (e) => (e.atr || 0) / Math.max(1e-9, e.nextOpen) * 100;
const physMult = (e) => {
  if (e.code === 'FLIP_SHORT') return atrP(e) >= 3.5 ? 1.5 : (atrP(e) < 2.0 ? 0.5 : 1.0);
  return e.breadth < 30 ? 1.5 : (e.breadth >= 55 ? 0.5 : 1.0);
};
const physCapBr = (e) => (e.code === 'CAPITULATION_FLIP' ? (e.breadth < 30 ? 1.5 : (e.breadth >= 55 ? 0.5 : 1.0)) : 1.0);
const physFsAtr = (e) => (e.code === 'FLIP_SHORT' ? (atrP(e) >= 3.5 ? 1.5 : (atrP(e) < 2.0 ? 0.5 : 1.0)) : 1.0);
const physFilter = (e) => {
  if (e.code === 'FLIP_SHORT') return e.fundRate * 1e4 >= -5 && atrP(e) >= 2.0;
  return e.breadth < 55;
};
const physFilterLoose = (e) => {
  if (e.code === 'FLIP_SHORT') return atrP(e) >= 2.0;
  return e.breadth < 55;
};

console.log('\n=== 2. PORTFOLIO TEST (`<= 1.0x` STRICT, `10%×10s`, `SL6/cap35%`, `Cd24h`, `TP+100%`) ===');
run('BASE PRO_10S (1.0x uniform)', { printQ: true });
run('CAP breadth-sized (1.5 / 1.0 / 0.5)', { multFn: physCapBr });
run('FS atrPct-sized   (1.5 / 1.0 / 0.5)', { multFn: physFsAtr });
run('BOTH physics-sized (0.5/1.0/1.5x)', { multFn: physMult, printQ: true });
run('Filter: FS(atr>=2%) + CAP(br<55%)', { filterFn: physFilterLoose, printQ: true });
run('Filter: FS(f>=-5,atr>=2)+CAP(br<55)', { filterFn: physFilter, printQ: true });
run('Filter: FS(f>=-5bp) only', { filterFn: (e) => e.code !== 'FLIP_SHORT' || e.fundRate * 1e4 >= -5 });
console.log('  -- Torture Check on BOTH physics-sized --');
run('BOTH physics-sized TORT', { multFn: physMult, feeRtPct: 0.25, stopSlipPct: 0.45 });
run('BOTH physics-sized GAP+10%', { multFn: physMult, feeRtPct: 0.50, stopSlipPct: 0.50, extraSlGapPct: 10 });
const hFn = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h & 1) === 0; };
run('BOTH physics-sized CoinHash A', { multFn: physMult, symPred: (s) => hFn(s) });
run('BOTH physics-sized CoinHash B', { multFn: physMult, symPred: (s) => !hFn(s) });
console.log('  -- Torture Check on BASE PRO_10S --');
run('BASE PRO_10S CoinHash A', { symPred: (s) => hFn(s) });
run('BASE PRO_10S CoinHash B', { symPred: (s) => !hFn(s) });
console.log('  -- Check `5%×20s` Physics-Sized (`<= 1.0x`, low DD!) --');
run('BASE PRO 5%×20s', { maxOpen: 20, pctEq: 0.05 });
run('PRO 5%×20s BOTH physics-sized', { maxOpen: 20, pctEq: 0.05, multFn: physMult });
