/**
 * PHASE 54E — ULTIMATE EXECUTIONER TEST:
 *   1. Compare `CAP_OI (NO-TP 48h–72h)` DIRECTLY against actual live `C1 (DROP50, 48h)` inside `X6` (`V5 + C1 + T1`)
 *      on the exact same 18M (25H2 | 26H1 | 26H2)! Does `CAP_OI` add real alpha on top of `C1`?
 *   2. Check `CAP_OI + CAP+60%` / `NO-TP 48h` against `SYSTEMIC` vs `IDIOSYNCRATIC` + `EX-TOP-3-DAYS`!
 *   3. Zero-survivorship 7-YEAR test (`mega_7y/1d`, 696 coins incl. LUNA/FTT/USTC/delisted!):
 *      Does single-coin capitulation flush (`r1 <= -15%`, LONG, 48h/72h, SL) survive delisted deaths,
 *      AND how does it compare to `C1` (systemic breadth >= 15%) over 7 full years?!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const { events } = JSON.parse(await fs.readFile(`${SCRATCH}/phase54_events_18m.json`, 'utf8'));
const v5Daily = JSON.parse(await fs.readFile(`${SCRATCH}/phase54_v5_18m_daily.json`, 'utf8'));

const P1D = path.join(os.homedir(), 'token_scanner_cache/mega_7y/1d');
const FUND = path.join(os.homedir(), 'token_scanner_cache/mega_7y/funding');
const DAY = 86_400_000, BAR_MS = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const corr = (a, b) => {
  const ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
};

// ---- Part 1: Load 7Y mega data for C1 (exact live C1 DROP50 48h!) + T1-10 + 7Y Single-Coin Flush test ----
const files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayMap = new Map(); // dayMs -> Map(sym -> {o,h,l,c,qv})
const syms = [];
for (const f of files) {
  const sym = f.replace('.json', '');
  const arr = JSON.parse(await fs.readFile(path.join(P1D, f), 'utf8'));
  if (!arr.length) continue;
  syms.push(sym);
  for (const r of arr) {
    const t = Number(r[0]);
    if (!dayMap.has(t)) dayMap.set(t, new Map());
    dayMap.get(t).set(sym, { o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), qv: Number(r[5] || 0) });
  }
}
const allDays = [...dayMap.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2020, 0, 1) && d <= Date.UTC(2026, 11, 25));

// Build exact C1 (DROP50 48h, breadth >= 15% of active perps <= -15% in 24h) daily return series across 7Y
const c1Daily = new Map();
const c1ActiveDays = new Set();
let c1Ep = null, c1Eps = 0;
for (let di = 1; di < allDays.length; di++) {
  const d = allDays[di], dPrev = allDays[di - 1];
  const mNow = dayMap.get(d), mPrev = dayMap.get(dPrev);
  let tot = 0, dropped = 0; const cands = [];
  for (const [sym, b] of mNow) {
    const p = mPrev.get(sym); if (!p || !(p.c > 0) || !(b.c > 0) || b.qv < 3_000_000) continue;
    const r = b.c / p.c - 1;
    tot++;
    if (r <= -0.15) { dropped++; cands.push({ sym, r, qv: b.qv, c: b.c }); }
  }
  const br = tot ? dropped / tot : 0;
  let dayRet = 0;
  if (c1Ep) {
    const kept = [];
    for (const l of c1Ep.legs) {
      const b = mNow.get(l.sym), p = mPrev.get(l.sym);
      if (b && p && p.c > 0) dayRet += l.w * (b.c / p.c - 1);
      else if (!b && di - c1Ep.startDi >= 1) dayRet += l.w * (-0.90); // honest delist penalty
      if (di - c1Ep.startDi < 2) kept.push(l);
    }
    if (di - c1Ep.startDi >= 2) { dayRet -= 0.0007; c1Ep = null; } // close at 48h
  } else if (br >= 0.15 && tot >= 10 && cands.length >= 2) {
    // Enter at next day open / close (using today's close d -> tomorrow's close d+1 for strict zero-lookahead!)
    cands.sort((a, b) => a.r - b.r);
    const pick = cands.slice(0, 50);
    const w = 1 / pick.length;
    c1Ep = { startDi: di, legs: pick.map((x) => ({ sym: x.sym, w })) };
    c1Eps++;
    dayRet -= 0.0007; // entry fee
  }
  c1Daily.set(d, dayRet);
  if (c1Ep) c1ActiveDays.add(d);
}
console.log(`7Y C1 (DROP50 48h, >=15% breadth): ${c1Eps} episodes`);

// Summarize C1 7Y and 18M
const sumRets = (pairs) => {
  let eq = 1000, pk = 1000, dd = 0; const rs = [];
  for (const [, r] of pairs) { eq *= Math.max(0.01, 1 + r); pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); rs.push(r); }
  const sr = std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0;
  return { eq, ret: (eq / 1000 - 1) * 100, dd, sr };
};
const c1_7y = sumRets(allDays.map((d) => [d, c1Daily.get(d) || 0]));
const c1_18m = sumRets(v5Daily.map((x) => [x.d, c1Daily.get(x.d) || 0]));
console.log(`  C1 7Y:  $${c1_7y.eq.toFixed(0)} (+${c1_7y.ret.toFixed(1)}%), DD ${c1_7y.dd.toFixed(1)}%, SR ${c1_7y.sr.toFixed(2)}`);
console.log(`  C1 18M: $${c1_18m.eq.toFixed(0)} (+${c1_18m.ret.toFixed(1)}%), DD ${c1_18m.dd.toFixed(1)}%, SR ${c1_18m.sr.toFixed(2)}`);

// ---- Part 2: 7Y ZERO-SURVIVORSHIP Single-Coin Flush Rebound (daily analog of CAPITULATION_FLIP!) ----
console.log('\n=== PART 1: 7Y ZERO-SURVIVORSHIP SINGLE-COIN FLUSH REBOUND (696 coins incl. delisted LUNA/FTT/USTC!) ===');
const simFlush7Y = (thrPct, holdDays, { onlySys = false, onlyIdio = false, slPct = 0.25 } = {}) => {
  const trades = [];
  for (let di = 1; di < allDays.length - holdDays; di++) {
    const d = allDays[di], dPrev = allDays[di - 1];
    const mNow = dayMap.get(d), mPrev = dayMap.get(dPrev);
    let tot = 0, dropped = 0; const hits = [];
    for (const [sym, b] of mNow) {
      const p = mPrev.get(sym); if (!p || !(p.c > 0) || !(b.c > 0) || b.qv < 3_000_000) continue;
      tot++; const r = b.c / p.c - 1;
      if (r <= -0.15) dropped++;
      if (r <= -thrPct / 100 && b.c > b.l && (b.c - b.l) / (b.h - b.l || 1) >= 0.35) hits.push({ sym, entry: b.c }); // bullish lower-wick catch like CAP_FLIP
    }
    const br = tot ? dropped / tot : 0;
    if (onlySys && br < 0.15) continue;
    if (onlyIdio && br >= 0.15) continue;
    for (const h of hits) {
      let ret = null;
      for (let k = 1; k <= holdDays; k++) {
        const bk = dayMap.get(allDays[di + k])?.get(h.sym);
        if (!bk) { ret = -0.90; break; } // delisted death!
        if (slPct > 0 && bk.l <= h.entry * (1 - slPct)) { ret = Math.min(bk.o, h.entry * (1 - slPct)) / h.entry - 1 - 0.002; break; }
        if (k === holdDays) ret = bk.c / h.entry - 1;
      }
      trades.push({ d, sym: h.sym, ret: ret - 0.0014, yr: new Date(d).getUTCFullYear() });
    }
  }
  const byYr = {};
  for (const t of trades) { const b = (byYr[t.yr] ||= []); b.push(t.ret); }
  const yrStr = Object.keys(byYr).sort().map((y) => `${y.slice(2)}:${(mean(byYr[y]) * 100 >= 0 ? '+' : '') + (mean(byYr[y]) * 100).toFixed(1)}%`).join(' ');
  const avg = mean(trades.map((t) => t.ret)) * 100;
  const wr = trades.length ? trades.filter((t) => t.ret > 0).length / trades.length * 100 : 0;
  return { n: trades.length, avg, wr, yrStr };
};
for (const [nm, o] of [
  ['ALL flush <=-15% (48h, SL-25%)', [15, 2, {}]],
  ['ALL flush <=-15% (72h, SL-25%)', [15, 3, {}]],
  ['SYSTEMIC br>=15% (72h, SL-25%)', [15, 3, { onlySys: true }]],
  ['IDIOSYNCRATIC br<15% (72h, SL-25%)', [15, 3, { onlyIdio: true }]],
  ['IDIOSYNCRATIC <=-20% (72h, SL-25%)', [20, 3, { onlyIdio: true }]],
  ['IDIOSYNCRATIC <=-25% (72h, SL-25%)', [25, 3, { onlyIdio: true }]]
]) {
  const r = simFlush7Y(...o);
  console.log(`  ${nm.padEnd(36)} | n=${String(r.n).padStart(4)} avg=${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2)}% WR=${r.wr.toFixed(1)}% | ${r.yrStr}`);
}

// ---- Part 3: Direct 18M Comparison: V5 + C1 vs V5 + C1 + CAP_OI (strictly <= 1.0x gross!) ----
console.log('\n=== PART 2: DOES CAP_OI (15m) ADD REAL VALUE *ON TOP OF* V5 + C1 (18M, STRICT <= 1.0x GROSS)? ===');
const simCap18 = ({ filter = null, maxHoldBars = 288, capGainPct = 0, maxOpen = 8, feeRtPct = 0.12, stopSlipPct = 0.20 } = {}) => {
  let realized = 0; const open = [], active = new Set(), closed = [];
  const flush = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= ts) { const o = open[i]; realized += o.pnlUsd; active.delete(o.sym); closed.push(o); open.splice(i, 1); }
    }
  };
  for (const ev of events) {
    flush(ev.ts);
    if (ev.code !== 'CAPITULATION_FLIP' || active.has(ev.sym) || open.length >= maxOpen) continue;
    if (filter && !filter(ev)) continue;
    const entry = ev.fwd[0]?.[0]; if (!(entry > 0) || entry <= ev.sl) continue;
    const eqNow = 1000 + realized, margin = eqNow / maxOpen;
    if (eqNow - open.reduce((s, o) => s + o.margin, 0) < margin - 1e-6) continue;
    let exitPx = entry, exitIdx = Math.min(ev.fwd.length - 1, maxHoldBars - 1), cf = 0;
    for (let f = 0; f < Math.min(ev.fwd.length, maxHoldBars); f++) {
      const [o, hi, lo, cl, bf] = ev.fwd[f]; cf += bf;
      if (lo <= ev.sl) { exitPx = Math.min(ev.sl, o) * (1 - stopSlipPct / 100); exitIdx = f; break; }
      if (capGainPct > 0 && hi >= entry * (1 + capGainPct / 100)) { exitPx = entry * (1 + capGainPct / 100); exitIdx = f; break; }
      if (f === Math.min(ev.fwd.length, maxHoldBars) - 1) { exitPx = cl; exitIdx = f; }
    }
    const netPct = ((exitPx - entry) / entry) * 100 - cf * 100 - feeRtPct;
    const pnlUsd = Math.max(-margin, (netPct / 100) * margin);
    const exitTs = ev.ts + (exitIdx + 1) * BAR_MS;
    active.add(ev.sym);
    open.push({ sym: ev.sym, ts: ev.ts, exitTs, pnlUsd, margin, day: new Date(ev.ts).toISOString().slice(0, 10), half: ev.half });
  }
  flush(Infinity);
  const byDay = new Map(); for (const t of closed) { const d = Math.floor(t.exitTs / DAY) * DAY; byDay.set(d, (byDay.get(d) || 0) + t.pnlUsd); }
  let eq = 1000; const dR = v5Daily.map((x) => { const p = byDay.get(x.d) || 0; const r = eq > 0 ? p / eq : 0; eq += p; return r; });
  return { dR, closed, eq };
};

const capOiNoTp = simCap18({ filter: (e) => e.oiChg4h < 0, maxHoldBars: 288 });
const capOi60 = simCap18({ filter: (e) => e.oiChg4h < 0, maxHoldBars: 288, capGainPct: 60 });
const capOiNoC1 = simCap18({ filter: (e) => e.oiChg4h < 0 && !c1ActiveDays.has(Math.floor(e.ts / DAY) * DAY), maxHoldBars: 288 });
const capOiIdio60 = simCap18({ filter: (e) => e.oiChg4h < 0 && e.breadth >= 20, maxHoldBars: 288, capGainPct: 60 });

console.log(`Daily corr(C1_48h, CAP_OI_1x) = ${corr(v5Daily.map((x) => c1Daily.get(x.d) || 0), capOiNoTp.dR).toFixed(3)}`);
console.log(`Daily corr(C1_48h, P1_ENS_V5) = ${corr(v5Daily.map((x) => c1Daily.get(x.d) || 0), v5Daily.map((x) => x.r)).toFixed(3)}`);
console.log(`CAP_OI trades OUTSIDE C1 active days: n=${capOiNoC1.closed.length}, endEq=$${capOiNoC1.eq.toFixed(0)} (vs ALL n=${capOiNoTp.closed.length}, $${capOiNoTp.eq.toFixed(0)})`);
console.log(`CAP_OI IDIO (br>=20%, CAP+60%) standalone 1x: n=${capOiIdio60.closed.length}, endEq=$${capOiIdio60.eq.toFixed(0)}`);

const M1 = Date.UTC(2026, 0, 1), M2 = Date.UTC(2026, 6, 1);
const evalPort = (lbl, c1Max, capW, capArr) => {
  let eq = 1000, pk = 1000, dd = 0; const h = { H2_25: 1, H1_26: 1, H2_26: 1 }, rs = [];
  for (let i = 0; i < v5Daily.length; i++) {
    const d = v5Daily[i].d;
    const wC1 = c1ActiveDays.has(d) ? c1Max : 0;
    const wCap = capW;
    const wV5 = Math.max(0, 1 - wC1 - wCap);
    const r = wV5 * v5Daily[i].r + wC1 * (c1Daily.get(d) || 0) + wCap * capArr[i];
    eq *= (1 + r); pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100);
    h[d < M1 ? 'H2_25' : d < M2 ? 'H1_26' : 'H2_26'] *= (1 + r);
    rs.push(r);
  }
  const sr = (mean(rs) / std(rs)) * Math.sqrt(365);
  console.log(`  ${lbl.padEnd(36)} | $${eq.toFixed(0).padStart(5)} (+${((eq / 1000 - 1) * 100).toFixed(0).padStart(3)}%) | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | ${((h.H2_25 - 1) * 100).toFixed(0)}% / ${((h.H1_26 - 1) * 100).toFixed(0)}% / ${((h.H2_26 - 1) * 100).toFixed(0)}%`);
};
evalPort('V5 only (100%)', 0, 0, capOiNoTp.dR);
evalPort('V5 + C1(<=20%) [X6 core]', 0.20, 0, capOiNoTp.dR);
evalPort('V5 + C1(<=20%) + CAP_OI(10%)', 0.20, 0.10, capOiNoTp.dR);
evalPort('V5 + C1(<=20%) + CAP_OI(20%)', 0.20, 0.20, capOiNoTp.dR);
evalPort('V5 + C1(<=20%) + CAP_OI+60%(15%)', 0.20, 0.15, capOi60.dR);
evalPort('V5 + C1(<=20%) + CAP_nonC1(15%)', 0.20, 0.15, capOiNoC1.dR);
evalPort('V5 + C1(<=20%) + CAP_IDIO+60%(15%)', 0.20, 0.15, capOiIdio60.dR);
evalPort('V5 + C1(<=30%) [more C1 instead]', 0.30, 0, capOiNoTp.dR);
