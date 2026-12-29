/**
 * PHASE 54D — TRY TO KILL `CAPITULATION_FLIP (oiChg4h < 0, 72h, NO-TP vs TP)` + MONSTER FUSION
 * Checks:
 *   1. Plateau on `oiChg4h` threshold (< +2, 0, -1, -2, -3, -5%) — zero knife-edge!
 *   2. Plateau on `maxHold` (24h, 36h, 48h, 60h, 72h)
 *   3. Top-10 trades / bad-tick check, median trade, EX-TOP-3-DAYS, EX-TOP-5-TRADES, EX-TOP-10-TRADES, EX-TOP-5-COINS
 *   4. Friction torture (REAL / TORT / BRUTAL / +30m / +60m / NO FUNDING)
 *   5. Systemic (breadth<20%) vs Idiosyncratic (breadth>=20%)
 *   6. 1x unlevered portfolio (maxOpen 5/8/10) + exact Fusion with `P1_ENS_V5` (`<= 1.0x` gross!) + 10k block bootstrap!
 *   7. 15m -> 1m/SL gap realism check + `18M` coin-level breadth (`% coins profitable`)
 */
import fs from 'node:fs/promises';
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const { events } = JSON.parse(await fs.readFile(`${SCRATCH}/phase54_events_18m.json`, 'utf8'));
const v5Daily = JSON.parse(await fs.readFile(`${SCRATCH}/phase54_v5_18m_daily.json`, 'utf8'));

const DAY_MS = 86_400_000, BAR_MS = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const med = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const corr = (a, b) => {
  const ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
};
function boot10k(rets, trials = 10_000, block = 14) {
  let seed = 202612; const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const n = rets.length, srs = [], dds = [];
  for (let t = 0; t < trials; t++) {
    let eq = 1, pk = 1, dd = 0, cnt = 0; const sm = [];
    while (cnt < n) { const st = Math.floor(rnd() * (n - block)); for (let k = 0; k < block && cnt < n; k++) { const r = rets[st + k]; sm.push(r); eq *= 1 + r; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk); cnt++; } }
    srs.push(std(sm) > 1e-9 ? (mean(sm) / std(sm)) * Math.sqrt(365) : 0); dds.push(dd * 100);
  }
  srs.sort((a, b) => a - b); dds.sort((a, b) => a - b);
  return { srP5: srs[Math.floor(trials * 0.05)], srMed: srs[Math.floor(trials * 0.5)], ddP95: dds[Math.floor(trials * 0.95)], pDd20: (dds.filter((x) => x >= 20).length / trials) * 100 };
}

function sim(cfg) {
  const {
    filter = null, delayBars = 1, feeRtPct = 0.12, stopSlipPct = 0.20,
    leverage = 3, fixedMargin = 100, maxOpen = 999, maxHoldBars = 288,
    noTp = true, capGainPct = 0, trailBeAtPct = 0, useFunding = true,
    useNotionalCap1x = false, startEq = 1000, longSlAtrMult = 0, catSlPct = 0
  } = cfg;
  let realized = 0, peak = startEq, maxDd = 0;
  const open = [], active = new Set(), closed = [];
  const flush = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= ts) {
        const o = open[i]; realized += o.pnlUsd; const eq = startEq + realized;
        peak = Math.max(peak, eq); maxDd = Math.max(maxDd, ((peak - eq) / peak) * 100);
        active.delete(o.sym); closed.push(o); open.splice(i, 1);
      }
    }
  };
  for (const ev of events) {
    flush(ev.ts);
    if (ev.code !== 'CAPITULATION_FLIP' || active.has(ev.sym) || open.length >= maxOpen) continue;
    if (filter && !filter(ev)) continue;
    const fStart = Math.max(0, delayBars - 1);
    if (ev.fwd.length <= fStart + 1) continue;
    const entry = ev.fwd[fStart][0];
    if (!(entry > 0)) continue;
    let sl = longSlAtrMult > 0 ? Math.max(ev.sl, ev.entryClose - ev.atr * longSlAtrMult) : ev.sl;
    if (catSlPct > 0) sl = Math.max(sl, ev.entryClose * (1 - catSlPct));
    if (entry <= sl) continue;

    const eqNow = startEq + realized;
    const margin = useNotionalCap1x ? (eqNow / Math.max(1, maxOpen)) : fixedMargin;
    if (eqNow - open.reduce((s, o) => s + o.margin, 0) < margin - 1e-6) continue;

    let curSl = sl, exitPx = entry, reason = 'TIME', exitIdx = Math.min(ev.fwd.length - 1, fStart + maxHoldBars - 1), cumFund = 0, beMoved = false;
    const lim = Math.min(ev.fwd.length, fStart + maxHoldBars);
    const tp1 = noTp ? 0 : ev.tp1, tp2 = noTp ? 0 : ev.tp2;
    let tp1Filled = false;
    for (let f = fStart; f < lim; f++) {
      const [o, hi, lo, cl, bf] = ev.fwd[f]; cumFund += bf;
      if (lo <= curSl) {
        exitPx = Math.min(curSl, o) * (1 - stopSlipPct / 100);
        reason = beMoved ? 'BE' : (tp1Filled ? 'BE' : 'SL'); exitIdx = f; break;
      }
      if (capGainPct > 0 && hi >= entry * (1 + capGainPct / 100)) {
        exitPx = entry * (1 + capGainPct / 100); reason = `CAP+${capGainPct}`; exitIdx = f; break;
      }
      if (tp2 > 0 && hi >= tp2) { exitPx = tp2; reason = 'TP2'; exitIdx = f; break; }
      if (!tp1Filled && tp1 > 0 && hi >= tp1) { tp1Filled = true; curSl = entry; }
      if (trailBeAtPct > 0 && !beMoved && hi >= entry * (1 + trailBeAtPct / 100)) { curSl = Math.max(curSl, entry); beMoved = true; }
      if (f === lim - 1) { exitPx = cl; reason = 'TIME'; exitIdx = f; }
    }
    const legPct = (e, x) => ((x - e) / e) * 100;
    const gross = tp1Filled ? legPct(entry, tp1) * 0.5 + legPct(entry, exitPx) * 0.5 : legPct(entry, exitPx);
    const fundPct = useFunding ? -cumFund * 100 : 0;
    const netPct = gross + fundPct - feeRtPct;
    const pnlUsd = Math.max(-margin, (netPct / 100) * margin * leverage);
    const exitTs = ev.ts + (exitIdx + 1) * BAR_MS;
    active.add(ev.sym);
    open.push({ sym: ev.sym, ts: ev.ts, exitTs, half: ev.half, day: new Date(ev.ts).toISOString().slice(0, 10), entry, exitPx, netPct, pnlUsd, margin, reason, breadth: ev.breadth, oiChg4h: ev.oiChg4h });
  }
  flush(Infinity);
  const eq = startEq + realized, h = { H2_25: 0, H1_26: 0, H2_26: 0 };
  for (const t of closed) h[t.half] += t.pnlUsd;
  const byDay = new Map(); for (const t of closed) { const d = Math.floor(t.exitTs / DAY_MS) * DAY_MS; byDay.set(d, (byDay.get(d) || 0) + t.pnlUsd); }
  let runEq = startEq; const dMap = new Map();
  for (const x of v5Daily) { const p = byDay.get(x.d) || 0; dMap.set(x.d, runEq > 0 ? p / runEq : 0); runEq += p; }
  const dRets = v5Daily.map((x) => dMap.get(x.d) || 0);
  const sr = std(dRets) > 0 ? (mean(dRets) / std(dRets)) * Math.sqrt(365) : 0;
  const wins = closed.filter((t) => t.pnlUsd > 0);
  const gw = wins.reduce((s, t) => s + t.pnlUsd, 0), gl = Math.abs(closed.filter((t) => t.pnlUsd <= 0).reduce((s, t) => s + t.pnlUsd, 0));
  const byCoin = new Map(); for (const t of closed) byCoin.set(t.sym, (byCoin.get(t.sym) || 0) + t.pnlUsd);
  const topC = [...byCoin.entries()].sort((a, b) => b[1] - a[1]);
  const topT = [...closed].sort((a, b) => b.pnlUsd - a.pnlUsd);
  const byDt = new Map(); for (const t of closed) byDt.set(t.day, (byDt.get(t.day) || 0) + t.pnlUsd);
  const topDt = [...byDt.entries()].sort((a, b) => b[1] - a[1]);
  const ex3C = realized - topC.slice(0, 3).reduce((s, x) => s + Math.max(0, x[1]), 0);
  const ex5T = realized - topT.slice(0, 5).reduce((s, x) => s + Math.max(0, x.pnlUsd), 0);
  const ex10T = realized - topT.slice(0, 10).reduce((s, x) => s + Math.max(0, x.pnlUsd), 0);
  const ex3Dt = realized - topDt.slice(0, 3).reduce((s, x) => s + Math.max(0, x[1]), 0);
  return { eq, ret: (eq / startEq - 1) * 100, pnl: realized, maxDd, sr, n: closed.length, wr: closed.length ? wins.length / closed.length * 100 : 0, pf: gl > 0 ? gw / gl : 0, h, allPos: h.H2_25 > 0 && h.H1_26 > 0 && h.H2_26 > 0, ex3C, ex5T, ex10T, ex3Dt, topC, topT, topDt, dRets, closed, medNet: med(closed.map((t) => t.netPct)), avgNet: mean(closed.map((t) => t.netPct)) };
}

const p = (nm, r) => console.log(`${r.allPos ? '★' : ' '}${nm.padEnd(30)} | $${r.eq.toFixed(0).padStart(5)} (${(r.ret >= 0 ? '+' : '') + r.ret.toFixed(0).padStart(3)}%) | ${r.h.H2_25 >= 0 ? '+' : ''}${r.h.H2_25.toFixed(0).padStart(4)} / ${r.h.H1_26 >= 0 ? '+' : ''}${r.h.H1_26.toFixed(0).padStart(4)} / ${r.h.H2_26 >= 0 ? '+' : ''}${r.h.H2_26.toFixed(0).padStart(4)} | DD ${r.maxDd.toFixed(1).padStart(4)}% | SR ${r.sr.toFixed(2).padStart(5)} | n=${String(r.n).padStart(3)} WR=${r.wr.toFixed(0).padStart(2)}% PF=${r.pf.toFixed(2)} | ex3C=${r.ex3C >= 0 ? '+' : ''}${r.ex3C.toFixed(0).padStart(4)} ex5T=${r.ex5T >= 0 ? '+' : ''}${r.ex5T.toFixed(0).padStart(4)} ex3D=${r.ex3Dt >= 0 ? '+' : ''}${r.ex3Dt.toFixed(0).padStart(4)}`);

console.log('=== 1. OI THRESHOLD PLATEAU (NO-TP 72h, 3x fixed $100, REAL 0.12%+20bp) ===');
for (const thr of [999, 5, 2, 0, -1, -2, -3, -5]) {
  p(thr === 999 ? 'ALL (no OI filter)' : `oiChg4h < ${thr}%`, sim({ filter: thr === 999 ? null : (e) => e.oiChg4h < thr }));
}

console.log('\n=== 2. HOLD HORIZON PLATEAU (oiChg4h < 0, NO-TP) ===');
for (const h of [8, 16, 24, 36, 48, 60, 72]) {
  p(`NO-TP hold=${h}h`, sim({ maxHoldBars: h * 4, filter: (e) => e.oiChg4h < 0 }));
}

console.log('\n=== 3. FRICTION, DELAY, CAP & TRAIL TORTURE (oiChg4h < 0, NO-TP 72h) ===');
const fOI = (e) => e.oiChg4h < 0;
p('REAL (0.12%+20bp, +15m)', sim({ filter: fOI }));
p('TORT (0.25%+45bp, +15m)', sim({ filter: fOI, feeRtPct: 0.25, stopSlipPct: 0.45 }));
p('BRUTAL (0.40%+75bp, +15m)', sim({ filter: fOI, feeRtPct: 0.40, stopSlipPct: 0.75 }));
p('DELAY +30m (REAL)', sim({ filter: fOI, delayBars: 2 }));
p('DELAY +60m (REAL)', sim({ filter: fOI, delayBars: 4 }));
p('NO FUNDING (REAL)', sim({ filter: fOI, useFunding: false }));
p('CAP +25% TP (no BE)', sim({ filter: fOI, capGainPct: 25 }));
p('CAP +40% TP (no BE)', sim({ filter: fOI, capGainPct: 40 }));
p('CAP +60% TP (no BE)', sim({ filter: fOI, capGainPct: 60 }));
p('BE move at +10% (72h)', sim({ filter: fOI, trailBeAtPct: 10 }));
p('BE move at +15% (72h)', sim({ filter: fOI, trailBeAtPct: 15 }));
p('longSlAtrCap=1.8', sim({ filter: fOI, longSlAtrMult: 1.8 }));
p('catSl=15%', sim({ filter: fOI, catSlPct: 0.15 }));
p('SYSTEMIC (br < 20%)', sim({ filter: (e) => e.oiChg4h < 0 && e.breadth < 20 }));
p('IDIOSYNCRATIC (br >= 20%)', sim({ filter: (e) => e.oiChg4h < 0 && e.breadth >= 20 }));
p('1x CASH (maxOpen=5, REAL)', sim({ filter: fOI, leverage: 1, useNotionalCap1x: true, maxOpen: 5 }));
p('1x CASH (maxOpen=8, REAL)', sim({ filter: fOI, leverage: 1, useNotionalCap1x: true, maxOpen: 8 }));
p('1x CASH (maxOpen=5, TORT)', sim({ filter: fOI, leverage: 1, useNotionalCap1x: true, maxOpen: 5, feeRtPct: 0.25, stopSlipPct: 0.45 }));
p('1x CASH (maxOpen=8, BRUTAL)', sim({ filter: fOI, leverage: 1, useNotionalCap1x: true, maxOpen: 8, feeRtPct: 0.40, stopSlipPct: 0.75 }));
p('1x CASH IDIO (maxOpen=5)', sim({ filter: (e) => e.oiChg4h < 0 && e.breadth >= 20, leverage: 1, useNotionalCap1x: true, maxOpen: 5 }));

console.log('\n=== 4. TOP-10 TRADES & DISTRIBUTION AUTOPSY (oiChg4h < 0, NO-TP 72h, 3x fixed $100) ===');
const best = sim({ filter: fOI });
console.log(`Avg net/trade: ${best.avgNet.toFixed(2)}% | Median net/trade: ${best.medNet.toFixed(2)}% | Profitable coins: ${best.topC.filter((x) => x[1] > 0).length}/${best.topC.length}`);
console.log(`EX-TOP-10-TRADES: +$${best.ex10T.toFixed(0)} | EX-TOP-3-DAYS: +$${best.ex3Dt.toFixed(0)} | EX-TOP-3-COINS: +$${best.ex3C.toFixed(0)}`);
console.log('Top 10 trades (sanity check for bad ticks!):');
for (const t of best.topT.slice(0, 10)) {
  console.log(`  ${t.day} ${t.sym.padEnd(13)} ${t.entry} -> ${t.exitPx.toPrecision(5)} (${t.netPct.toFixed(1)}%, +$${t.pnlUsd.toFixed(0)}, ${t.reason}, br=${t.breadth.toFixed(0)}%, oi=${t.oiChg4h.toFixed(1)}%)`);
}
console.log('Top 5 entry days:', best.topDt.slice(0, 5).map(([d, v]) => `${d}:+$${v.toFixed(0)}`).join(', '));
console.log('Worst 5 entry days:', best.topDt.slice(-5).map(([d, v]) => `${d}:$${v.toFixed(0)}`).join(', '));

console.log('\n=== 5. STRICT <= 1.0x PORTFOLIO FUSION WITH P1_ENS_V5 (18M + 10k BOOTSTRAP!) ===');
const v5R = v5Daily.map((x) => x.r);
const c5 = sim({ filter: fOI, leverage: 1, useNotionalCap1x: true, maxOpen: 5 });
const c8 = sim({ filter: fOI, leverage: 1, useNotionalCap1x: true, maxOpen: 8 });
console.log(`Daily corr(CAP_72h_NOTP_OI_1x_5s, V5) = ${corr(c5.dRets, v5R).toFixed(3)}`);
console.log(`Daily corr(CAP_72h_NOTP_OI_1x_8s, V5) = ${corr(c8.dRets, v5R).toFixed(3)}`);
const M1 = Date.UTC(2026, 0, 1), M2 = Date.UTC(2026, 6, 1);
const evalMix = (lbl, w, cr) => {
  const rs = v5R.map((r, i) => (1 - w) * r + w * cr[i]);
  let eq = 1000, pk = 1000, dd = 0; const h = { H2_25: 1, H1_26: 1, H2_26: 1 };
  for (let i = 0; i < rs.length; i++) { eq *= (1 + rs[i]); pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); h[v5Daily[i].d < M1 ? 'H2_25' : v5Daily[i].d < M2 ? 'H1_26' : 'H2_26'] *= (1 + rs[i]); }
  const sr = (mean(rs) / std(rs)) * Math.sqrt(365);
  const b = boot10k(rs);
  console.log(`  ${lbl.padEnd(28)} | $${eq.toFixed(0).padStart(5)} (+${((eq / 1000 - 1) * 100).toFixed(0).padStart(3)}%) | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Boot(P5=${b.srP5.toFixed(2)}, DD95=${b.ddP95.toFixed(1)}%, P20=${b.pDd20.toFixed(1)}%) | ${((h.H2_25 - 1) * 100).toFixed(0)}% / ${((h.H1_26 - 1) * 100).toFixed(0)}% / ${((h.H2_26 - 1) * 100).toFixed(0)}%`);
};
evalMix('100% P1_ENS_V5', 0, c5.dRets);
evalMix('90% V5 + 10% CAP_OI_1x(5s)', 0.10, c5.dRets);
evalMix('80% V5 + 20% CAP_OI_1x(5s)', 0.20, c5.dRets);
evalMix('70% V5 + 30% CAP_OI_1x(5s)', 0.30, c5.dRets);
evalMix('85% V5 + 15% CAP_OI_1x(8s)', 0.15, c8.dRets);
evalMix('75% V5 + 25% CAP_OI_1x(8s)', 0.25, c8.dRets);
