/**
 * PHASE 70 (P14 + P16) — LIVE BREADTH PARITY, SMOOTH PHYSICS, `PHYS+SL8`,
 *   HYBRID `10%/20s` BATCH SIZING, & `V5 + PHYS_10S` UNIFIED `<= 1.0x` FRONTIER!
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
const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]; };

// Build approximate "top-mover-only breadth" (from active events within ±6h, mimicking live top-18 |chg24h|>=8%!)
const moverByHour = new Map();
for (const e of events) {
  const hb = Math.floor(e.ts / HOUR_MS);
  let rec = moverByHour.get(hb); if (!rec) { rec = { up: 0, tot: 0 }; moverByHour.set(hb, rec); }
  rec.tot++; if (e.chg24h > 0) rec.up++;
}
const getMoverBreadth = (ts) => {
  const hb = Math.floor(ts / HOUR_MS);
  let up = 0, tot = 0;
  for (let h = hb - 5; h <= hb; h++) { const r = moverByHour.get(h); if (r) { up += r.up; tot += r.tot; } }
  return tot >= 5 ? (up / tot) * 100 : 50;
};
// Check correlation & MAE between full-155 breadth vs mover-only breadth!
const bs = [], ms = [];
for (const e of events) if (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0) { bs.push(e.breadth); ms.push(getMoverBreadth(e.ts)); }
const mae = mean(bs.map((b, i) => Math.abs(b - ms[i])));
const agree30 = bs.filter((b, i) => (b < 30) === (ms[i] < 30)).length / bs.length * 100;
const agree55 = bs.filter((b, i) => (b >= 55) === (ms[i] >= 55)).length / bs.length * 100;
console.log(`=== P14A: MOVER-ONLY BREADTH vs FULL-155 BREADTH ON ${bs.length} CAP EVENTS ===`);
console.log(`  MAE = ${mae.toFixed(1)} pct-pts | <30% crash-regime agreement = ${agree30.toFixed(1)}% | >=55% greed agreement = ${agree55.toFixed(1)}%`);

function simLeg(ev, { slAtr = 6, slCapPct = 0.35, tpLongCapPct = 1.0, feeRtPct = 0.12, stopSlipPct = 0.20, extraSlGapPct = 0 } = {}) {
  const entry = ev.nextOpen; if (!(entry > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT', atr = ev.atr || entry * 0.015;
  const dist = Math.min(entry * slCapPct, Math.max(entry * 0.02, atr * slAtr));
  const sl = isShort ? entry + dist : entry - dist;
  const tp = (!isShort && tpLongCapPct > 0) ? entry * (1 + tpLongCapPct) : 0;
  let xp = entry, cf = 0, ei = 0; const lim = Math.min(192, ev.fwd.length); const path = [];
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

function run(lbl, { maxOpen = 10, pctEq = 0.10, slAtr = 6, slCapPct = 0.35, multFn = () => 1.0, feeRtPct = 0.12, stopSlipPct = 0.20, extraSlGapPct = 0, boot = false } = {}) {
  let eq = 1000, open = [], act = new Set(), cd = new Map(), trades = [], liqs = 0;
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { eq += open[i].pnl; cd.set(open[i].sym, open[i].exitTs + 24 * HOUR_MS); act.delete(open[i].sym); open.splice(i, 1); } };
  for (const ev of events) {
    fl(ev.ts);
    if (!((ev.code === 'FLIP_SHORT' && ev.fundRate < 0) || (ev.code === 'CAPITULATION_FLIP' && ev.oiChg4h < 0))) continue;
    if (act.has(ev.sym) || (cd.get(ev.sym) || 0) > ev.ts || open.length >= maxOpen) continue;
    const used = open.reduce((s, o) => s + o.m, 0);
    const m = Math.min(eq - used, eq * pctEq * multFn(ev, open.length));
    if (m < 10) continue;
    const o = simLeg(ev, { slAtr, slCapPct, feeRtPct, stopSlipPct, extraSlGapPct }); if (!o) continue;
    let pnl = m * (o.r / 100); if (pnl <= -m) { pnl = -m; liqs++; }
    const tr = { sym: ev.sym, half: ev.half, ts: ev.ts, exitTs: o.exitTs, m, pnl, r: o.r, path: o.path };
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
  const cagr = ((eq / 1000) ** (365 / N_DAYS) - 1) * 100;
  const cal = ddW > 0 ? cagr / ddW : 0;
  const byH = HALVES.map((h) => trades.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0));
  const byC = new Map(); for (const t of trades) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex5C = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  console.log(`${lbl.padEnd(36)} | $${eq.toFixed(0).padStart(6)} | MTM-W ${ddW.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2).padStart(5)} | tr=${String(trades.length).padStart(3)} | ex5C $${ex5C.toFixed(0).padStart(5)} | [${byH.map(v=>v.toFixed(0)).join('/')}]`);
  if (boot) {
    let rng = 54321; const rnd = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
    const eqs = new Float64Array(5000), dds = new Float64Array(5000);
    for (let i = 0; i < 5000; i++) {
      let e = 1000, pk = 1000, mdd = 0;
      for (let t = 0; t < N_DAYS; ) { const s = Math.floor(rnd() * (N_DAYS - 7)); for (let k = 0; k < 7 && t < N_DAYS; k++, t++) { e *= (1 + dRet[s + k]); pk = Math.max(pk, e); mdd = Math.max(mdd, (pk - e) / pk * 100); } }
      eqs[i] = e; dds[i] = mdd;
    }
    console.log(`   Boot5k: P5=$${pct(eqs,0.05).toFixed(0)} P50=$${pct(eqs,0.50).toFixed(0)} P95=$${pct(eqs,0.95).toFixed(0)} | DD P50=${pct(dds,0.50).toFixed(1)}% P95=${pct(dds,0.95).toFixed(1)}% | P(loss)=${(Array.from(eqs).filter(x=>x<1000).length/50).toFixed(2)}%`);
  }
  return { eq, ddW, sr, cal, dRet };
}

const atrP = (e) => (e.atr || 0) / Math.max(1e-9, e.nextOpen) * 100;
const stepMult = (e) => e.code === 'FLIP_SHORT' ? (atrP(e) >= 3.5 ? 1.5 : (atrP(e) < 2 ? 0.5 : 1.0)) : (e.breadth < 30 ? 1.5 : (e.breadth >= 55 ? 0.5 : 1.0));
const stepMover = (e) => { const mb = getMoverBreadth(e.ts); return e.code === 'FLIP_SHORT' ? (atrP(e) >= 3.5 ? 1.5 : (atrP(e) < 2 ? 0.5 : 1.0)) : (mb < 30 ? 1.5 : (mb >= 55 ? 0.5 : 1.0)); };
const smoothMult = (e) => e.code === 'FLIP_SHORT'
  ? clamp(0.5 + ((atrP(e) - 1.5) / 2.5), 0.5, 1.5)
  : clamp(1.5 - ((e.breadth - 20) / 40), 0.5, 1.5);
const hybrid20Mult = (e, nOpen) => stepMult(e) * (nOpen < 8 ? 1.0 : 0.5);

console.log('\n=== P14B: STEP vs MOVER-BREADTH vs SMOOTH vs `PHYS+SL8` (`<= 1.0x` STRICT!) ===');
const base10 = run('BASE PRO_10S (1.0x uniform)', {});
const ph10 = run('PHYS_10S step (full-155 br)', { multFn: stepMult, boot: true });
run('PHYS_10S step (MOVER-ONLY br!)', { multFn: stepMover });
const sm10 = run('PHYS_10S SMOOTH linear ramp', { multFn: smoothMult, boot: true });
const phSl8 = run('PHYS_10S + SL8/cap50% (<=1.0x)', { multFn: stepMult, slAtr: 8, slCapPct: 0.50, boot: true });
const smSl8 = run('SMOOTH_10S + SL8/cap50%', { multFn: smoothMult, slAtr: 8, slCapPct: 0.50 });
run('PHYS_10S + SL8/50 GAP+10%', { multFn: stepMult, slAtr: 8, slCapPct: 0.50, feeRtPct: 0.50, stopSlipPct: 0.50, extraSlGapPct: 10 });
run('PHYS_8S (12.5%×8s, SL6/35)', { maxOpen: 8, pctEq: 0.125, multFn: stepMult });
run('PHYS_HYBRID (10% <8 open, else 5%)', { maxOpen: 20, pctEq: 0.10, multFn: hybrid20Mult, boot: true });

console.log('\n=== P16: UNIFIED `P1_ENS_V5` + `PHYS_10S` / `PHYS+SL8` (`<= 1.0x` STRICT, `$10k`, `542d`) ===');
const blend = (lbl, wV5, rA) => {
  let e = 10000, pk = 10000, dd = 0, worst = 0;
  const rs = allDays.map((_, i) => { const r = wV5 * v5Ret[i] + (1 - wV5) * rA[i]; worst = Math.min(worst, r); e *= (1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); return r; });
  const cagr = ((e / 10000) ** (365 / N_DAYS) - 1) * 100;
  const sr = (mean(rs) / std(rs)) * Math.sqrt(365);
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(6)} | CAGR ${cagr.toFixed(0).padStart(4)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${(cagr/dd).toFixed(2).padStart(5)} | worst ${(worst*100).toFixed(2)}%`);
};
blend('100% V5', 1.0, base10.dRet);
blend('50/50 V5 + PRO_10S', 0.5, base10.dRet);
blend('50/50 V5 + PHYS_10S (SL6/35)', 0.5, ph10.dRet);
blend('50/50 V5 + SMOOTH_10S (SL6/35)', 0.5, sm10.dRet);
blend('50/50 V5 + PHYS_10S (SL8/50)', 0.5, phSl8.dRet);
blend('60/40 V5 + PHYS_10S (SL8/50)', 0.6, phSl8.dRet);
blend('70/30 V5 + PHYS_10S (SL8/50)', 0.7, phSl8.dRet);
