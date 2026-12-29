/**
 * PHASE 54C — EXECUTIONER KILL-OR-CROWN ON `CAPITULATION_FLIP (72h)` + `P1_ENS_V5` FUSION
 * Tries every brutal attack to kill the lone survivor from Phase 54B across 18M (25H2 | 26H1 | 26H2).
 */
import fs from 'node:fs/promises';
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const { events } = JSON.parse(await fs.readFile(`${SCRATCH}/phase54_events_18m.json`, 'utf8'));
const v5Daily = JSON.parse(await fs.readFile(`${SCRATCH}/phase54_v5_18m_daily.json`, 'utf8'));

const DAY_MS = 86_400_000, BAR_MS = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const corr = (a, b) => {
  const ma = mean(a), mb = mean(b);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
};

function sim(cfg) {
  const {
    code = 'CAPITULATION_FLIP',
    filter = null,
    delayBars = 1,          // 1 = next 15m bar open; 2 = +30m open!
    feeRtPct = 0.12,
    stopSlipPct = 0.20,
    leverage = 3,
    fixedMargin = 100,
    maxOpen = 999,
    maxHoldBars = 288,
    tp1Scale = 0.5,
    noTp = false,
    longSlAtrCap = 0,
    catSlPct = 0,
    useFunding = true,
    useNotionalCap1x = false, // 1x cash-funded portfolio (eq / maxSlots)
    startEq = 1000
  } = cfg;

  let realized = 0, peak = startEq, maxDd = 0;
  const open = [], activeSyms = new Set(), closed = [];
  const flush = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= ts) {
        const o = open[i]; realized += o.pnlUsd;
        const eq = startEq + realized; peak = Math.max(peak, eq);
        maxDd = Math.max(maxDd, ((peak - eq) / peak) * 100);
        activeSyms.delete(o.sym); closed.push(o); open.splice(i, 1);
      }
    }
  };
  for (const ev of events) {
    flush(ev.ts);
    if (ev.code !== code || activeSyms.has(ev.sym) || open.length >= maxOpen) continue;
    if (filter && !filter(ev)) continue;
    const fStart = Math.max(0, delayBars - 1);
    if (ev.fwd.length <= fStart + 1) continue;
    const entry = ev.fwd[fStart][0];
    if (!(entry > 0)) continue;
    const isShort = ev.dir === 'SHORT';
    let sl = ev.sl;
    if (!isShort && longSlAtrCap > 0) sl = Math.max(sl, ev.entryClose - ev.atr * longSlAtrCap);
    if (catSlPct > 0) sl = isShort ? Math.min(sl, ev.entryClose * (1 + catSlPct)) : Math.max(sl, ev.entryClose * (1 - catSlPct));
    if ((isShort && entry >= sl) || (!isShort && entry <= sl)) continue;

    const eqNow = startEq + realized;
    const margin = useNotionalCap1x ? (eqNow / Math.max(1, maxOpen)) : fixedMargin;
    if (eqNow - open.reduce((s, o) => s + o.margin, 0) < margin - 1e-6) continue;

    const tp1 = noTp ? 0 : ev.tp1, tp2 = noTp ? 0 : ev.tp2;
    let tp1Filled = false, curSl = sl, exitPx = entry, reason = 'TIME', exitIdx = Math.min(ev.fwd.length - 1, fStart + maxHoldBars - 1), cumFund = 0;
    const lim = Math.min(ev.fwd.length, fStart + maxHoldBars);
    for (let f = fStart; f < lim; f++) {
      const [o, hi, lo, cl, bf] = ev.fwd[f]; cumFund += bf;
      const slHit = isShort ? hi >= curSl : lo <= curSl;
      const tp1Hit = !tp1Filled && tp1 > 0 && (isShort ? lo <= tp1 : hi >= tp1);
      const tp2Hit = tp2 > 0 && (isShort ? lo <= tp2 : hi >= tp2);
      if (slHit) {
        const bfPx = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
        exitPx = isShort ? bfPx * (1 + stopSlipPct / 100) : bfPx * (1 - stopSlipPct / 100);
        reason = tp1Filled ? 'BE' : 'SL'; exitIdx = f; break;
      }
      if (tp2Hit) { exitPx = tp2; reason = 'TP2'; exitIdx = f; break; }
      if (tp1Hit) { tp1Filled = true; curSl = entry; }
      if (f === lim - 1) { exitPx = cl; reason = 'TIME'; exitIdx = f; }
    }
    const legPct = (e, x) => (isShort ? (e - x) / e : (x - e) / e) * 100;
    const gross = tp1Filled ? legPct(entry, tp1) * tp1Scale + legPct(entry, exitPx) * (1 - tp1Scale) : legPct(entry, exitPx);
    const fundPct = useFunding ? (isShort ? cumFund * 100 : -cumFund * 100) : 0;
    const netPct = gross + fundPct - feeRtPct;
    const notional = margin * leverage;
    const pnlUsd = Math.max(-margin, (netPct / 100) * notional);
    const exitTs = ev.ts + (exitIdx + 1) * BAR_MS;
    activeSyms.add(ev.sym);
    open.push({ sym: ev.sym, ts: ev.ts, exitTs, half: ev.half, breadth: ev.breadth, netPct, pnlUsd, margin, reason, fundPct, day: new Date(ev.ts).toISOString().slice(0, 10) });
  }
  flush(Infinity);

  const eq = startEq + realized, h = { H2_25: 0, H1_26: 0, H2_26: 0 };
  for (const t of closed) h[t.half] += t.pnlUsd;
  const byDay = new Map();
  for (const t of closed) { const d = Math.floor(t.exitTs / DAY_MS) * DAY_MS; byDay.set(d, (byDay.get(d) || 0) + t.pnlUsd); }
  const dMap = new Map();
  let runEq = startEq;
  for (const x of v5Daily) {
    const p = byDay.get(x.d) || 0;
    const r = runEq > 0 ? p / runEq : 0;
    dMap.set(x.d, r); runEq += p;
  }
  const dRets = v5Daily.map((x) => dMap.get(x.d) || 0);
  const sr = std(dRets) > 0 ? (mean(dRets) / std(dRets)) * Math.sqrt(365) : 0;
  const wins = closed.filter((t) => t.pnlUsd > 0);
  const gw = wins.reduce((s, t) => s + t.pnlUsd, 0), gl = Math.abs(closed.filter((t) => t.pnlUsd <= 0).reduce((s, t) => s + t.pnlUsd, 0));
  const byCoin = new Map(); for (const t of closed) byCoin.set(t.sym, (byCoin.get(t.sym) || 0) + t.pnlUsd);
  const topC = [...byCoin.entries()].sort((a, b) => b[1] - a[1]);
  const topT = [...closed].sort((a, b) => b.pnlUsd - a.pnlUsd);
  const ex3C = realized - topC.slice(0, 3).reduce((s, x) => s + Math.max(0, x[1]), 0);
  const ex5T = realized - topT.slice(0, 5).reduce((s, x) => s + Math.max(0, x.pnlUsd), 0);
  const allPos = h.H2_25 > 0 && h.H1_26 > 0 && h.H2_26 > 0;
  return { eq, ret: (eq / startEq - 1) * 100, pnl: realized, maxDd, sr, n: closed.length, wr: closed.length ? wins.length / closed.length * 100 : 0, pf: gl > 0 ? gw / gl : 0, h, allPos, ex3C, ex5T, topC, topT, dRets, closed, avgFund: closed.length ? mean(closed.map((t) => t.fundPct)) : 0 };
}

const p = (nm, r) => console.log(`${r.allPos ? '★' : ' '}${nm.padEnd(33)} | $${r.eq.toFixed(0).padStart(5)} (${(r.ret >= 0 ? '+' : '') + r.ret.toFixed(0).padStart(3)}%) | ${r.h.H2_25 >= 0 ? '+' : ''}${r.h.H2_25.toFixed(0).padStart(4)} / ${r.h.H1_26 >= 0 ? '+' : ''}${r.h.H1_26.toFixed(0).padStart(4)} / ${r.h.H2_26 >= 0 ? '+' : ''}${r.h.H2_26.toFixed(0).padStart(4)} | DD ${r.maxDd.toFixed(1).padStart(4)}% | SR ${r.sr.toFixed(2).padStart(5)} | n=${String(r.n).padStart(3)} WR=${r.wr.toFixed(0).padStart(2)}% PF=${r.pf.toFixed(2)} | ex3C=${r.ex3C >= 0 ? '+' : ''}${r.ex3C.toFixed(0).padStart(4)} ex5T=${r.ex5T >= 0 ? '+' : ''}${r.ex5T.toFixed(0).padStart(4)}`);

console.log('=== 1. HOLD HORIZON PLATEAU (CAPITULATION_FLIP, REAL 0.12%+20bp, nextOpen, 3x fixed $100) ===');
for (const h of [8, 16, 24, 36, 48, 60, 72]) p(`hold=${h}h`, sim({ maxHoldBars: h * 4 }));

console.log('\n=== 2. FRICTION, DELAY & FUNDING TORTURE (CAPITULATION_FLIP 72h) ===');
p('REAL (0.12% + 20bp, +15m)', sim({}));
p('TORT (0.25% + 45bp, +15m)', sim({ feeRtPct: 0.25, stopSlipPct: 0.45 }));
p('BRUTAL (0.40% + 75bp, +15m)', sim({ feeRtPct: 0.40, stopSlipPct: 0.75 }));
p('DELAY +30m (0.12% + 20bp)', sim({ delayBars: 2 }));
p('DELAY +60m (0.12% + 20bp)', sim({ delayBars: 4 }));
p('NO FUNDING (check drag)', sim({ useFunding: false }));
p('NO TP (pure 72h hold + SL)', sim({ noTp: true }));
p('TP1=33% (let runner breathe)', sim({ tp1Scale: 0.33 }));
p('TP1=65%', sim({ tp1Scale: 0.65 }));
p('longSlAtrCap=1.8', sim({ longSlAtrCap: 1.8 }));
p('catSl=15%', sim({ catSlPct: 0.15 }));
p('1x UNLEVERED (maxOpen=5)', sim({ leverage: 1, useNotionalCap1x: true, maxOpen: 5 }));
p('1x UNLEVERED (maxOpen=8)', sim({ leverage: 1, useNotionalCap1x: true, maxOpen: 8 }));
p('1x UNLEVERED TORT (maxOpen=5)', sim({ leverage: 1, useNotionalCap1x: true, maxOpen: 5, feeRtPct: 0.25, stopSlipPct: 0.45 }));

console.log('\n=== 3. C1 OVERLAP AUDIT (SYSTEMIC CRASH breadth<20% vs IDIOSYNCRATIC breadth>=20%) ===');
p('SYSTEMIC (breadth < 20%)', sim({ filter: (e) => e.breadth < 20 }));
p('NORMAL (breadth 20–50%)', sim({ filter: (e) => e.breadth >= 20 && e.breadth < 50 }));
p('GREEN (breadth >= 50%)', sim({ filter: (e) => e.breadth >= 50 }));
p('ALL IDIOSYNCRATIC (br >= 20%)', sim({ filter: (e) => e.breadth >= 20 }));
p('chg24h < -15% (deep flush)', sim({ filter: (e) => e.chg24h < -15 }));
p('chg24h -8% to -15% (mild)', sim({ filter: (e) => e.chg24h >= -15 }));
p('oiChg4h < 0 (flush OI drop)', sim({ filter: (e) => e.oiChg4h < 0 }));
p('oiChg4h >= 0 (knife OI rise)', sim({ filter: (e) => e.oiChg4h >= 0 }));
p('fundRate <= 0 (shorts pay)', sim({ filter: (e) => e.fundRate <= 0 }));
p('fundRate > 0 (longs pay)', sim({ filter: (e) => e.fundRate > 0 }));
p('V5 robz > 0 (bull CVD)', sim({ filter: (e) => e.v5 && e.v5.robz > 0 }));
p('V5 robz <= 0 (bear CVD)', sim({ filter: (e) => e.v5 && e.v5.robz <= 0 }));

console.log('\n=== 4. CONCENTRATION & TOP-DAYS / TOP-COINS AUTOPSY (CAP_72h REAL) ===');
const base = sim({});
console.log('Avg funding earned/paid per trade:', base.avgFund.toFixed(3) + '%');
console.log('Top 5 coins:', base.topC.slice(0, 5).map(([s, v]) => `${s}:+$${v.toFixed(0)}`).join(', '));
console.log('Worst 5 coins:', base.topC.slice(-5).map(([s, v]) => `${s}:$${v.toFixed(0)}`).join(', '));
const byDt = new Map(); for (const t of base.closed) byDt.set(t.day, (byDt.get(t.day) || 0) + t.pnlUsd);
const topDt = [...byDt.entries()].sort((a, b) => b[1] - a[1]);
console.log('Top 5 entry days:', topDt.slice(0, 5).map(([d, v]) => `${d}:+$${v.toFixed(0)}`).join(', '));
console.log('Worst 5 entry days:', topDt.slice(-5).map(([d, v]) => `${d}:$${v.toFixed(0)}`).join(', '));
console.log('Exit reasons:', base.closed.reduce((a, t) => ((a[t.reason] = (a[t.reason] || 0) + 1), a), {}));
// Remove top 3 entry days check
const top3Dt = new Set(topDt.slice(0, 3).map((x) => x[0]));
const exTop3Dt = base.closed.filter((t) => !top3Dt.has(t.day)).reduce((s, t) => s + t.pnlUsd, 0);
console.log(`EX-TOP-3-ENTRY-DAYS PnL: +$${exTop3Dt.toFixed(0)} (vs total +$${base.pnl.toFixed(0)})`);

console.log('\n=== 5. BONUS CHECK: FLIP_SHORT + V5_CONTRA (robz > 0) TORTURE ===');
const fsBase = { code: 'FLIP_SHORT', maxHoldBars: 32, filter: (e) => e.v5 && e.v5.robz > 0 };
p('FLIP_SHORT + V5_CONTRA (REAL)', sim(fsBase));
p('FLIP_SHORT + V5_CONTRA (TORT)', sim({ ...fsBase, feeRtPct: 0.25, stopSlipPct: 0.45 }));
p('FLIP_SHORT + V5_CONTRA (BRUTAL)', sim({ ...fsBase, feeRtPct: 0.40, stopSlipPct: 0.75 }));
p('FLIP_SHORT + V5_CONTRA (72h)', sim({ ...fsBase, maxHoldBars: 288 }));

console.log('\n=== 6. PORTFOLIO FUSION WITH P1_ENS_V5 (18M, STRICT <= 1.0x GROSS!) ===');
const cap1x = sim({ leverage: 1, useNotionalCap1x: true, maxOpen: 5 });
const cap3x = sim({});
const v5R = v5Daily.map((x) => x.r);
console.log(`Daily corr(CAP_72h_1x, P1_ENS_V5) = ${corr(cap1x.dRets, v5R).toFixed(3)}`);
console.log(`Daily corr(CAP_72h_3x, P1_ENS_V5) = ${corr(cap3x.dRets, v5R).toFixed(3)}`);
const evalMix = (lbl, wCap, capRets) => {
  const rs = v5R.map((r, i) => (1 - wCap) * r + wCap * capRets[i]);
  let eq = 1000, pk = 1000, dd = 0; const h = { H2_25: 1, H1_26: 1, H2_26: 1 };
  const M1 = Date.UTC(2026, 0, 1), M2 = Date.UTC(2026, 6, 1);
  for (let i = 0; i < rs.length; i++) {
    eq *= (1 + rs[i]); pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100);
    h[v5Daily[i].d < M1 ? 'H2_25' : v5Daily[i].d < M2 ? 'H1_26' : 'H2_26'] *= (1 + rs[i]);
  }
  const sr = std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0;
  const cal = dd > 0 ? (((eq / 1000) ** (365 / rs.length) - 1) * 100) / dd : 0;
  console.log(`  ${lbl.padEnd(28)} | $${eq.toFixed(0).padStart(5)} (+${((eq / 1000 - 1) * 100).toFixed(1).padStart(5)}%) | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(1)} | ${((h.H2_25 - 1) * 100).toFixed(1)}% / ${((h.H1_26 - 1) * 100).toFixed(1)}% / ${((h.H2_26 - 1) * 100).toFixed(1)}%`);
};
evalMix('100% P1_ENS_V5 (0% CAP)', 0, cap1x.dRets);
evalMix('90% V5 + 10% CAP_72h (1x)', 0.10, cap1x.dRets);
evalMix('80% V5 + 20% CAP_72h (1x)', 0.20, cap1x.dRets);
evalMix('70% V5 + 30% CAP_72h (1x)', 0.30, cap1x.dRets);
evalMix('90% V5 + 10% CAP_72h (3x*!)', 0.10, cap3x.dRets);
evalMix('85% V5 + 15% CAP_72h (3x*!)', 0.15, cap3x.dRets);
