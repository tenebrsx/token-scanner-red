/**
 * PHASE 94 — REAL `18M` `1m`-BAR ANALYSIS:
 *   1. All `Wallet A-Lab` books (`PRO_10S` .. `APEX_ML_EXIT` .. `SAFE20_ML_EXIT`) under `G0 / G10 / G20` + `PASS -0.25×ATR`
 *   2. `LOGIT_PHYS CAP P(SL)>=35%` exact `1m` check + `150`-trial random-exit null
 *   3. `V5 + A-LAB` (`50/50`, `80/20`, `90/10`, **dynamic cash-sweeping `<= 1.0×`**, & `[CROSS-MARGIN OVERLAY]`) on `542d`!
 *   4. Deep `1m` forensic autopsy of ALL 4 original `Wallet A` core states (`FLIP_SHORT`, `CAPITULATION_FLIP`,
 *      `STRONG_SHORT`, `STRONG_LONG`) using REAL `oi4h`, `funding`, `whale1h`, `retail1h`, `breadth`, `flushRate`!
 */
import fs from 'node:fs/promises';
const IN = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase93_18m_1m_events.json';
const V5_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json';
const EXIT_MODEL = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_exit_logit.json', 'utf8'));
const { totalBars, countsByCode, events } = JSON.parse(await fs.readFile(IN, 'utf8'));
const v5Raw = JSON.parse(await fs.readFile(V5_PATH, 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const days = [...v5ByDay.keys()].sort();
const v5Ret = days.map((d) => v5ByDay.get(d) || 0);
const HOUR_MS = 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));

function predCapSlProb(fMap) {
  const m = EXIT_MODEL.capSlHazardLogit; let z = m.b0;
  for (let i = 0; i < m.features.length; i++) {
    const v = Number(fMap[m.features[i]]); if (!Number.isFinite(v)) return 0;
    z += Math.max(-5, Math.min(5, (v - m.mu[i]) / m.sd[i])) * m.w[i];
  }
  return sig(z);
}

function evalOutcome(e, { gap = 0, sl6 = false, pass25 = false, fundCut5 = false, logit = false } = {}) {
  const g0 = e.g0; // [r, exTs, re, mfe, mae, fR, fc5, fillFee, chk]
  if (pass25 && e.p25 && gap === 0) return { r: e.p25[0], exTs: e.p25[1], re: 'P25' };
  if (sl6 && e.sl6) return { r: gap >= 20 ? e.sl6[2] : e.sl6[0], exTs: gap >= 20 ? e.sl6[3] : e.sl6[1], re: 'SL6' };
  let r = gap === 0 ? g0[0] : (gap === 10 ? e.g10[0] : e.g20[0]);
  let exTs = gap === 0 ? g0[1] : (gap === 10 ? e.g10[1] : e.g20[1]);
  let re = gap === 0 ? g0[2] : (gap === 10 ? e.g10[2] : e.g20[2]);
  if (fundCut5 && e.code === 'FLIP_SHORT' && g0[6] && g0[6][1] < exTs) {
    return { r: g0[6][0] - (gap > 0 ? 0.38 : 0), exTs: g0[6][1], re: 'FC5' };
  }
  if (logit && e.code === 'CAPITULATION_FLIP' && Array.isArray(g0[8])) {
    for (const [hr, curR, mfe, mom4h, slLeftPct, fAcc, flNow, brNow, mts] of g0[8]) {
      if (mts >= exTs) break;
      const prob = predCapSlProb({ curR, mfe, giveback: mfe - curR, mom4h, slLeftPct, atrPct: e.atrPct, flushNow: flNow, brNow, fracTime: hr / 48 });
      if (prob >= EXIT_MODEL.threshold) {
        const fee = g0[7] + 0.05 + 0.02 + (gap > 0 ? 0.38 : 0);
        return { r: curR + fAcc - fee, exTs: mts, re: 'ML' };
      }
    }
  }
  return { r, exTs, re };
}

function runBook(cfg, gap = 0) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), capDay = new Map();
  let trs = 0, sls = 0, mls = 0, fcs = 0, utilSum = 0, utilN = 0;
  const pnlByDay = new Map(), closed = [];
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) {
      const t = open[i]; eq += t.pnl;
      const dk = new Date(t.exTs).toISOString().slice(0, 10);
      pnlByDay.set(dk, (pnlByDay.get(dk) || 0) + t.pnl);
      if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d);
      if (cfg.brk && d >= 15) brk = true; else if (cfg.brk && d <= 7.5) brk = false;
      cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); closed.push(t); open.splice(i, 1);
    }
  };
  let prevD = '';
  for (const e of events) {
    fl(e.ts);
    const dk = new Date(e.ts).toISOString().slice(0, 10);
    if (dk !== prevD) { utilSum += eq > 0 ? open.reduce((s, o) => s + o.m, 0) / eq : 0; utilN++; prevD = dk; }
    const isC = e.code === 'CAPITULATION_FLIP';
    const isF = e.code === 'FLIP_SHORT';
    if (!( (isF && e.fundBps < 0) || (isC && e.oic < 0) )) continue;
    if (isC && cfg.skipBr && e.br >= cfg.skipBr) continue;
    if (isC && cfg.minFl && e.fl < cfg.minFl) continue;
    if (isC && cfg.maxCapChg != null && e.chg > cfg.maxCapChg) continue;
    if (isC && cfg.maxCapDay && (capDay.get(dk) || 0) >= cfg.maxCapDay) continue;
    if (act.has(e.sym) || (cd.get(e.sym) || 0) > e.ts || open.length >= cfg.maxOpen) continue;
    const pm = cfg.phys ? (isF ? (e.atrPct >= 3.5 ? 1.5 : (e.atrPct < 2 ? 0.5 : 1)) : (e.br < 30 ? 1.5 : (e.br >= 55 ? 0.5 : 1))) : 1;
    const rawM = eq * (isC ? cfg.capPct : cfg.fsPct) * pm * (brk ? 0.5 : 1);
    const used = open.reduce((s, o) => s + o.m, 0);
    const m = cfg.phys ? Math.min(eq - used, rawM) : rawM;
    if (eq - used < m || m < Math.max(10, cfg.phys ? rawM * 0.5 : 10)) continue;
    const o = evalOutcome(e, { gap, sl6: cfg.sl6, pass25: cfg.pass25, fundCut5: cfg.fCut5, logit: cfg.logit });
    if (o.re === 'S') sls++; if (o.re === 'ML') mls++; if (o.re === 'FC5') fcs++; trs++;
    if (isC) capDay.set(dk, (capDay.get(dk) || 0) + 1);
    act.add(e.sym); open.push({ sym: e.sym, era: e.era, exTs: o.exTs, m, pnl: Math.max(-m, m * (o.r / 100)) });
  }
  fl(1e15);
  let ee = 1000;
  const dRet = days.map((d) => { const p = pnlByDay.get(d) || 0; const r = ee > 0 ? p / ee : 0; ee = Math.max(1, ee + p); return r; });
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex5 = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  const eras = ['H2_25', 'H1_26', 'Q3_26', 'Q4_26'].map((id) => `${id.slice(0, 2)}:${closed.filter((t) => t.era === id).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join('|');
  return { eq, dd, sr, trs, slPct: trs ? (sls / trs) * 100 : 0, mls, fcs, ex5, eras, dRet, util: utilN ? (utilSum / utilN) * 100 : 0 };
}

console.log(`=== PHASE 94: FULL 18M REAL 1m BACKTEST (${(totalBars / 1e6).toFixed(1)}M REAL 1m BARS, ${events.length} SIGNALS) ===`);
console.log('Counts:', countsByCode);

const BOOKS = [
  ['PRO_10S (SL6/35)',           { maxOpen: 10, fsPct: 0.10, capPct: 0.10, sl6: true }],
  ['PHYS_10S (SL6/35)',          { maxOpen: 10, fsPct: 0.10, capPct: 0.10, phys: true, sl6: true }],
  ['PHYS_10S (SL8/50)',          { maxOpen: 10, fsPct: 0.10, capPct: 0.10, phys: true }],
  ['SAFE_7Y (10s,br<55,3C,Brk)', { maxOpen: 10, fsPct: 0.10, capPct: 0.10, skipBr: 55, maxCapDay: 3, brk: true }],
  ['SAFE_CAP5 (10s,br<55,CAP.5)',{ maxOpen: 10, fsPct: 0.10, capPct: 0.05, skipBr: 55, brk: true }],
  ['SAFE_20S_C5 (5/2.5,br<55)',  { maxOpen: 20, fsPct: 0.05, capPct: 0.025, skipBr: 55, brk: true }],
  ['SAFE20_ML_EXIT (+fC5+L35)',  { maxOpen: 20, fsPct: 0.05, capPct: 0.025, skipBr: 55, brk: true, fCut5: true, logit: true }],
  ['SAFE_20S_F50 (fl>=50)',      { maxOpen: 20, fsPct: 0.05, capPct: 0.025, skipBr: 55, minFl: 50, brk: true }],
  ['APEX_F50D20 (5/2.5, <=-20)', { maxOpen: 20, fsPct: 0.05, capPct: 0.025, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true }],
  ['APEX_V2 (5/5, fCut5)',       { maxOpen: 20, fsPct: 0.05, capPct: 0.05, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true }],
  ['APEX_ML_EXIT (V2+LogSL35)',  { maxOpen: 20, fsPct: 0.05, capPct: 0.05, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true, logit: true }],
  ['APEX_V2_PASS25 (maker)',     { maxOpen: 20, fsPct: 0.05, capPct: 0.05, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true, pass25: true }],
  ['APEX_V2_22 (5/5, <=-22)',    { maxOpen: 20, fsPct: 0.05, capPct: 0.05, skipBr: 55, minFl: 50, maxCapChg: -22, brk: true, fCut5: true }],
  ['APEX_V2_10S (10/10, fCut5)', { maxOpen: 10, fsPct: 0.10, capPct: 0.10, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true }]
];

console.log(`\n${'Book (18M REAL 1m, $1k start)'.padEnd(30)} | ${'G0 ($/DD/SR/n/SL/u)'.padEnd(28)} | ${'G10'.padEnd(6)} | ${'G20'.padEnd(6)} | ex5 / Eras (G0)`);
const resMap = {};
for (const [nm, cfg] of BOOKS) {
  const g0 = runBook(cfg, 0), g10 = runBook(cfg, 10), g20 = runBook(cfg, 20);
  resMap[nm] = { g0, g10, g20 };
  console.log(`${nm.padEnd(30)} | $${g0.eq.toFixed(0).padStart(4)}/${g0.dd.toFixed(0).padStart(2)}%/${g0.sr.toFixed(2)}/n${String(g0.trs).padStart(3)}/S${g0.slPct.toFixed(0).padStart(2)}%/u${g0.util.toFixed(1)} | $${g10.eq.toFixed(0).padStart(4)} | $${g20.eq.toFixed(0).padStart(4)} | x$${g0.ex5.toFixed(0).padStart(4)} ${g0.eras}${g0.mls ? ` [ML:${g0.mls}]` : ''}${g0.fcs ? ` [FC:${g0.fcs}]` : ''}`);
}

// ---------- V5 + A-LAB (`18M` REAL `1m`, `$10k` START!) ----------
console.log('\n=== V5 + A-LAB ON REAL 18M `1m` (`542d`, `$10k` START, `<= 1.0x` STRICT + DYNAMIC SWEEP!) ===');
function summ(lbl, rs) {
  let e = 10000, pk = 10000, dd = 0, w = 0;
  for (const r of rs) { const rr = Math.max(-0.99, r); w = Math.min(w, rr); e *= (1 + rr); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100;
  const sr = std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0;
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | CAGR ${cagr.toFixed(0).padStart(4)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${(cagr / Math.max(0.1, dd)).toFixed(2).padStart(5)} | w ${(w * 100).toFixed(1)}%`);
}
// Daily max flushRate for causal dynamic cash-sweeper (uses PREVIOUS day's max flushRate — ZERO lookahead!)
const maxFlByDay = new Map();
for (const e of events) { const d = new Date(e.ts).toISOString().slice(0, 10); maxFlByDay.set(d, Math.max(maxFlByDay.get(d) || 0, e.fl)); }
const dynSweep = (rA, calmW = 0.90, panicW = 0.50, thr = 40) => v5Ret.map((v, i) => {
  const prevFl = i > 0 ? (maxFlByDay.get(days[i - 1]) || 0) : 0;
  const wV = prevFl >= thr ? panicW : calmW;
  return wV * v + (1 - wV) * rA[i];
});
const apxMl = resMap['APEX_ML_EXIT (V2+LogSL35)'];
const apx10 = resMap['APEX_V2_10S (10/10, fCut5)'];
const phSl8 = resMap['PHYS_10S (SL8/50)'];
const safe7 = resMap['SAFE_7Y (10s,br<55,3C,Brk)'];
const safeC5 = resMap['SAFE_20S_C5 (5/2.5,br<55)'];
for (const [gk, gl] of [['g0', 'GAP+0%'], ['g20', 'GAP+20%']]) {
  console.log(`\n--- 18M REAL 1m ${gl} ---`);
  if (gk === 'g0') summ('100% V5 (solo)', v5Ret);
  summ('50/50 V5 + PHYS_10S (SL8/50)', v5Ret.map((v, i) => 0.5 * v + 0.5 * phSl8[gk].dRet[i]));
  summ('50/50 V5 + SAFE_7Y',          v5Ret.map((v, i) => 0.5 * v + 0.5 * safe7[gk].dRet[i]));
  summ('50/50 V5 + SAFE_20S_C5',      v5Ret.map((v, i) => 0.5 * v + 0.5 * safeC5[gk].dRet[i]));
  summ('50/50 V5 + APEX_ML_EXIT',     v5Ret.map((v, i) => 0.5 * v + 0.5 * apxMl[gk].dRet[i]));
  summ('80/20 V5 + APEX_ML_EXIT',     v5Ret.map((v, i) => 0.8 * v + 0.2 * apxMl[gk].dRet[i]));
  summ('80/20 V5 + APEX_V2_10S',      v5Ret.map((v, i) => 0.8 * v + 0.2 * apx10[gk].dRet[i]));
  summ('DYN 90/50 V5+APEX_ML (fl≥40)', dynSweep(apxMl[gk].dRet, 0.90, 0.50, 40));
  summ('DYN 90/50 V5+APEX10S (fl≥40)', dynSweep(apx10[gk].dRet, 0.90, 0.50, 40));
  summ('100%V5 + 100%APEX_ML [OVLY]',  v5Ret.map((v, i) => v + apxMl[gk].dRet[i]));
}

// ---------- DEEP `1m` AUTOPSY OF ALL 4 ORIGINAL `WALLET A` CORE STATES (12h-deduped!) ----------
console.log('\n=== ALL 4 ORIGINAL `WALLET A` CORE STATES ON 18M REAL 1m (12h-DEDUPED PER CODE+SYM) ===');
function dedup(code) {
  const last = new Map(), out = [];
  for (const e of events) { if (e.code !== code) continue; if (e.ts - (last.get(e.sym) || 0) < 12 * HOUR_MS) continue; last.set(e.sym, e.ts); out.push(e); }
  return out;
}
function sliceStat(lbl, arr, invert = false) {
  if (arr.length < 5) return;
  const r0 = arr.map((e) => invert ? -e.g0[0] - 0.24 : e.g0[0]);
  const r20 = arr.map((e) => invert ? -e.g0[0] - 0.24 : e.g20[0]);
  const wr = r0.filter((x) => x > 0).length / r0.length * 100;
  const pos = r0.filter((x) => x > 0).reduce((s, x) => s + x, 0), neg = Math.abs(r0.filter((x) => x < 0).reduce((s, x) => s + x, 0));
  console.log(`  ${lbl.padEnd(32)} | n=${String(arr.length).padStart(4)} | WR ${wr.toFixed(1).padStart(4)}% | PF ${(neg > 0 ? pos / neg : 99).toFixed(2).padStart(4)} | avg0 ${mean(r0) >= 0 ? '+' : ''}${mean(r0).toFixed(2)}% | avg20 ${mean(r20) >= 0 ? '+' : ''}${mean(r20).toFixed(2)}%`);
}
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'STRONG_LONG']) {
  const arr = dedup(code);
  console.log(`\n[${code}] (raw n=${arr.length})`);
  sliceStat('ALL (raw)', arr);
  sliceStat('INVERTED (opposite dir)', arr, true);
  sliceStat('fund < 0bp', arr.filter((e) => e.fundBps < 0));
  sliceStat('fund in [-10, 0)bp', arr.filter((e) => e.fundBps >= -10 && e.fundBps < 0));
  sliceStat('fund >= 0bp', arr.filter((e) => e.fundBps >= 0));
  sliceStat('fund >= +1bp', arr.filter((e) => e.fundBps >= 1));
  sliceStat('oi4h < 0%', arr.filter((e) => e.oic < 0));
  sliceStat('oi4h < -3%', arr.filter((e) => e.oic < -3));
  sliceStat('oi4h > +3%', arr.filter((e) => e.oic > 3));
  sliceStat('breadth < 30%', arr.filter((e) => e.br < 30));
  sliceStat('breadth >= 55%', arr.filter((e) => e.br >= 55));
  sliceStat('flushRate >= 50%', arr.filter((e) => e.fl >= 50));
  sliceStat('chg24h <= -20%', arr.filter((e) => e.chg <= -20));
  sliceStat('chg24h >= +20%', arr.filter((e) => e.chg >= 20));
  sliceStat('whale > retail (wh>rt)', arr.filter((e) => e.wh != null && e.rt != null && e.wh > e.rt));
  sliceStat('retail > whale (rt>wh)', arr.filter((e) => e.wh != null && e.rt != null && e.rt > e.wh));
  if (code === 'STRONG_SHORT') {
    sliceStat('SS: fund<0 & oi4h<0', arr.filter((e) => e.fundBps < 0 && e.oic < 0));
    sliceStat('SS: fund>0 & oi4h>0', arr.filter((e) => e.fundBps > 0 && e.oic > 0));
    sliceStat('SS: INVERT + oi4h<0', arr.filter((e) => e.oic < 0), true);
    sliceStat('SS: INVERT + fl>=50%', arr.filter((e) => e.fl >= 50), true);
  }
  if (code === 'STRONG_LONG') {
    sliceStat('SL: fund<=0 & oi4h>0', arr.filter((e) => e.fundBps <= 0 && e.oic > 0));
    sliceStat('SL: fund>0 & oi4h>0 & br>=55', arr.filter((e) => e.fundBps > 0 && e.oic > 0 && e.br >= 55));
    sliceStat('SL: fl>=50% (dip buy)', arr.filter((e) => e.fl >= 50));
    sliceStat('SL: INVERT + fund>1bp', arr.filter((e) => e.fundBps > 1), true);
  }
}
