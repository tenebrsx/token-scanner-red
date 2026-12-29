/**
 * PHASE 61C — FORENSIC MURDER AUDIT ON `A-REBORN` (`FS48 + CAP48 + SS-INV`)
 * Hunts for ANY hidden bug, negative SL, missing stop, realized-only DD illusion,
 * C1-crash-day concentration, top-trade dependency, or lookahead in `phase54a`!
 */
import fs from 'node:fs/promises';
const { events } = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json', 'utf8'));
const v5Raw = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json', 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const allDays = [...v5ByDay.keys()].sort();
const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);
const BAR_MS = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

// 1. Check SL% distribution & negative-SL bug!
let negSlCount = 0;
const atrPcts = [], sl6Pcts = [];
for (const e of events) {
  const atrPct = e.nextOpen > 0 ? (e.atr / e.nextOpen) * 100 : 0;
  atrPcts.push(atrPct);
  const s6 = e.dir === 'SHORT' ? e.nextOpen + e.atr * 6 : e.nextOpen - e.atr * 6;
  if (e.code === 'CAPITULATION_FLIP' && s6 <= 0) negSlCount++;
  sl6Pcts.push(e.nextOpen > 0 ? (e.atr * 6 / e.nextOpen) * 100 : 0);
}
atrPcts.sort((a, b) => a - b); sl6Pcts.sort((a, b) => a - b);
console.log(`=== 1. SANITY: ATR% & SL=6xATR CHECK ===`);
console.log(`  ATR%  P50=${atrPcts[Math.floor(atrPcts.length*0.5)].toFixed(2)}% P90=${atrPcts[Math.floor(atrPcts.length*0.9)].toFixed(2)}% MAX=${atrPcts.at(-1).toFixed(2)}%`);
console.log(`  SL6%  P50=${sl6Pcts[Math.floor(sl6Pcts.length*0.5)].toFixed(2)}% P90=${sl6Pcts[Math.floor(sl6Pcts.length*0.9)].toFixed(2)}% MAX=${sl6Pcts.at(-1).toFixed(2)}% | negSL(CAP)=${negSlCount}`);

// 2. Check exact trade-level distribution & REAL MTM DD (bar-by-bar hourly snapshots!)
function runAudit(label, routeFn, { fixedMargin = 100, pctEq = 0, maxOpen = 10, stopSlipPct = 0.20, feeRtPct = 0.12 } = {}) {
  let eq = 1000, pkReal = 1000, ddReal = 0, pkMtm = 1000, ddMtm = 0, liqs = 0, slHits = 0, negSlHit = 0;
  const open = [], closed = [], active = new Set();
  const mtmByDay = new Map(); // day -> worst intrabar mtm eq
  const realizedByDay = new Map();

  // Event-driven 15m simulation with active trade bar-by-bar MTM tracking
  const eventsByTs = events;
  const flushAndMark = (upToTs) => {
    // Check exits & compute MTM at upToTs
    let mtmSum = 0;
    for (let i = open.length - 1; i >= 0; i--) {
      const o = open[i];
      if (o.exitTs <= upToTs) {
        eq += o.pnl;
        pkReal = Math.max(pkReal, eq); ddReal = Math.max(ddReal, (pkReal - eq) / pkReal * 100);
        const dk = new Date(o.exitTs).toISOString().slice(0, 10);
        realizedByDay.set(dk, (realizedByDay.get(dk) || 0) + o.pnl);
        active.delete(o.sym); closed.push(o); open.splice(i, 1);
      } else {
        // Approximate current MTM using exact fwd bar at `upToTs`
        const barIdx = Math.min(o.fwd.length - 1, Math.max(0, Math.floor((upToTs - o.ts) / BAR_MS)));
        const lo = o.fwd[barIdx][2], hi = o.fwd[barIdx][1];
        const advPx = o.isShort ? hi : lo;
        const uRet = o.isShort ? (o.entry - advPx) / o.entry : (advPx - o.entry) / o.entry;
        mtmSum += Math.max(-o.margin, o.notional * uRet);
      }
    }
    const curMtm = eq + mtmSum;
    pkMtm = Math.max(pkMtm, curMtm);
    ddMtm = Math.max(ddMtm, (pkMtm - curMtm) / pkMtm * 100);
    const dk = new Date(upToTs).toISOString().slice(0, 10);
    if (!mtmByDay.has(dk) || curMtm < mtmByDay.get(dk)) mtmByDay.set(dk, curMtm);
  };

  for (const ev of eventsByTs) {
    flushAndMark(ev.ts);
    const cfg = routeFn(ev);
    if (!cfg || active.has(ev.sym) || open.length >= maxOpen || !ev.fwd?.length) continue;
    const entry = cfg.startBar ? ev.fwd[cfg.startBar]?.[0] : ev.nextOpen;
    if (!(entry > 0)) continue;
    const isShort = cfg.invert ? ev.dir !== 'SHORT' : ev.dir === 'SHORT';
    const atr = ev.atr || entry * 0.015;
    let sl = cfg.slAtr > 0 ? (isShort ? entry + atr * cfg.slAtr : entry - atr * cfg.slAtr) : 0;
    if (sl <= 0) { sl = 0; negSlHit++; } // guard!
    const sb = cfg.startBar || 0;
    const end = Math.min(ev.fwd.length, sb + cfg.bars);
    let xp = entry, cf = 0, exitIdx = end - 1, reason = 'TIME';
    for (let f = sb; f < end; f++) {
      const [o, hi, lo, cl, bf] = ev.fwd[f]; cf += bf;
      if (sl > 0 && (isShort ? hi >= sl : lo <= sl)) {
        const fill = isShort ? Math.max(sl, o) : Math.min(sl, o);
        xp = isShort ? fill * (1 + stopSlipPct / 100) : fill * (1 - stopSlipPct / 100);
        exitIdx = f; reason = 'SL'; slHits++; break;
      }
      if (f === end - 1) xp = cl;
    }
    const g = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100;
    const r = g + (isShort ? cf * 100 : -cf * 100) - feeRtPct;
    const margin = pctEq > 0 ? eq * pctEq : fixedMargin;
    const used = open.reduce((s, o) => s + o.margin, 0);
    if (margin < 15 || eq - used < margin) continue;
    const notional = margin;
    let pnl = notional * (r / 100);
    if (pnl <= -margin) { pnl = -margin; liqs++; }
    active.add(ev.sym);
    open.push({ sym: ev.sym, code: ev.code, day: new Date(ev.ts).toISOString().slice(0, 10), ts: ev.ts, exitTs: ev.ts + (exitIdx + 1) * BAR_MS, entry, sl, isShort, fwd: ev.fwd, margin, notional, pnl, r, reason, breadth: ev.breadth, half: ev.half });
  }
  flushAndMark(Date.UTC(2027, 0, 1));
  console.log(`\n=== ${label} ===`);
  const byH = ['H2_25', 'H1_26', 'H2_26'].map((h) => closed.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0));
  console.log(`  Eq $${eq.toFixed(0)} | Realized DD ${ddReal.toFixed(1)}% | WORST MTM DD ${ddMtm.toFixed(1)}% | tr=${closed.length} slHits=${slHits} negSL=${negSlHit} liq=${liqs} | [${byH.map((x)=>x.toFixed(0)).join('/')}]`);
  // Non-systemic (breadth >= 25%) vs systemic (breadth < 25%)!
  const sys = closed.filter((t) => t.breadth < 25), nonSys = closed.filter((t) => t.breadth >= 25);
  console.log(`  Systemic(br<25%): n=${sys.length} $${sys.reduce((s,t)=>s+t.pnl,0).toFixed(0)} | Non-Sys(br>=25%): n=${nonSys.length} $${nonSys.reduce((s,t)=>s+t.pnl,0).toFixed(0)}`);
  const top5 = [...closed].sort((a, b) => b.r - a.r).slice(0, 5);
  const bot5 = [...closed].sort((a, b) => a.r - b.r).slice(0, 5);
  console.log('  Top 5:', top5.map((t) => `${t.sym}(${t.code[0]},${t.day}):${t.r.toFixed(1)}%`).join(' | '));
  console.log('  Bot 5:', bot5.map((t) => `${t.sym}(${t.code[0]},${t.day},${t.reason}):${t.r.toFixed(1)}%`).join(' | '));
  // Check coin concentration
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const topC = [...byC.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  console.log('  Top 5 coins:', topC.map(([c, v]) => `${c}:$${v.toFixed(0)}`).join(', '), `| uniqueCoins=${byC.size}`);
  // Check daily blend vs V5 with true half returns
  const dRet = allDays.map((d) => (realizedByDay.get(d) || 0) / 1000);
  const dMtm = allDays.map((d, idx) => (mtmByDay.get(d) ?? (idx > 0 ? eq : 1000)));
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  console.log(`  542d SR=${sr.toFixed(2)} | Avg trade $${mean(closed.map((t)=>t.pnl)).toFixed(2)} (${mean(closed.map((t)=>t.r)).toFixed(2)}%)`);
  // Compounded pctEq check!
  return dRet;
}

const rFS = runAudit('FS(fund<0) 48h SL=6x (fixed $100, 1x)', (e) => (e.code === 'FLIP_SHORT' && e.fundRate < 0) ? { bars: 192, slAtr: 6 } : null);
const rCap = runAudit('CAP(oi<0) 48h SL=6x (fixed $100, 1x)', (e) => (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0) ? { bars: 192, slAtr: 6 } : null);
const rReb = runAudit('A-REBORN FS48+CAP48 (fixed $100, 1x)', (e) => {
  if (e.code === 'FLIP_SHORT' && e.fundRate < 0) return { bars: 192, slAtr: 6 };
  if (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0) return { bars: 192, slAtr: 6 };
  return null;
});
runAudit('A-REBORN FS48+CAP48 (COMP 10% eq/trade, 1x)', (e) => {
  if (e.code === 'FLIP_SHORT' && e.fundRate < 0) return { bars: 192, slAtr: 6 };
  if (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0) return { bars: 192, slAtr: 6 };
  return null;
}, { pctEq: 0.10 });
runAudit('A-REBORN+SSINV (fixed $100, 1x)', (e) => {
  if (e.code === 'FLIP_SHORT' && e.fundRate < 0) return { bars: 192, slAtr: 6 };
  if (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0) return { bars: 192, slAtr: 6 };
  if (e.code === 'STRONG_SHORT' && e.v5?.cvdZ > 0.5) return { bars: 32, invert: true, slAtr: 6 };
  return null;
});

// Check C1 overlap specifically on CAP48 + V5 blend per half!
console.log('\n=== 3. PER-HALF BLEND CHECK (`100% V5` vs `75/25` vs `60/40`) ===');
for (const [lbl, wA] of [['100% V5', 0], ['75% V5 + 25% A-REBORN', 0.25], ['60% V5 + 40% A-REBORN', 0.40]]) {
  const rs = v5Ret.map((r, i) => (1 - wA) * r + wA * rReb[i]);
  let eq = 10_000, pk = 10_000, dd = 0;
  const hs = [[], [], []];
  for (let i = 0; i < rs.length; i++) {
    eq *= 1 + rs[i]; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100);
    hs[allDays[i] < '2026-01-01' ? 0 : allDays[i] < '2026-07-01' ? 1 : 2].push(rs[i]);
  }
  const sr = std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0;
  console.log(`  ${lbl.padEnd(28)} | $${eq.toFixed(0).padStart(6)} | DD ${dd.toFixed(1)}% | SR ${sr.toFixed(2)} | [${hs.map((h)=>((h.reduce((p,r)=>p*(1+r),1)-1)*100).toFixed(1)+'%').join(' / ')}]`);
}
