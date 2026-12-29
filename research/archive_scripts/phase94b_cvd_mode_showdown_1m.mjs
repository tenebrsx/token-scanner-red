/**
 * PHASE 94B — `113.94M` REAL `1m` BARS: `PROXY` vs `LIVE70` vs `TAKER` SHOWDOWN + `V5` SWEEP + ALL 4 STATES!
 */
import fs from 'node:fs/promises';
const IN = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase93b_18m_1m_cvd_modes.json';
const V5_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json';
const EXIT_MODEL = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_exit_logit.json', 'utf8'));
const { totalBars, counts, events } = JSON.parse(await fs.readFile(IN, 'utf8'));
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
function evalOut(e, { gap = 0, pass25 = false, fCut5 = false, logit = false } = {}) {
  const g0 = e.g0; // [r, exTs, re, fc5, fillFee, chk]
  if (pass25 && e.p25 && gap === 0) return { r: e.p25[0], exTs: e.p25[1], re: 'P25' };
  let r = gap === 0 ? g0[0] : e.g20[0];
  let exTs = gap === 0 ? g0[1] : e.g20[1];
  let re = gap === 0 ? g0[2] : e.g20[2];
  if (fCut5 && e.code === 'FLIP_SHORT' && g0[3] && g0[3][1] < exTs) return { r: g0[3][0] - (gap > 0 ? 0.38 : 0), exTs: g0[3][1], re: 'FC5' };
  if (logit && e.code === 'CAPITULATION_FLIP' && Array.isArray(g0[5])) {
    for (const [hr, curR, mfe, mom4h, slLeftPct, fAcc, flNow, brNow, mts] of g0[5]) {
      if (mts >= exTs) break;
      if (predCapSlProb({ curR, mfe, giveback: mfe - curR, mom4h, slLeftPct, atrPct: e.atrPct, flushNow: flNow, brNow, fracTime: hr / 48 }) >= EXIT_MODEL.threshold) {
        return { r: curR + fAcc - (g0[4] + 0.07 + (gap > 0 ? 0.38 : 0)), exTs: mts, re: 'ML' };
      }
    }
  }
  return { r, exTs, re };
}
function runBook(evs, cfg, gap = 0) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), capDay = new Map();
  let trs = 0, sls = 0, mls = 0, fcs = 0, uSum = 0, uN = 0, prevD = '';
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
  for (const e of evs) {
    fl(e.ts);
    const dk = new Date(e.ts).toISOString().slice(0, 10);
    if (dk !== prevD) { uSum += eq > 0 ? open.reduce((s, o) => s + o.m, 0) / eq : 0; uN++; prevD = dk; }
    const isC = e.code === 'CAPITULATION_FLIP', isF = e.code === 'FLIP_SHORT';
    if (!((isF && e.fundBps < 0) || (isC && e.oic < 0))) continue;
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
    const o = evalOut(e, { gap, pass25: cfg.pass25, fCut5: cfg.fCut5, logit: cfg.logit });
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
  return { eq, dd, sr, trs, slPct: trs ? (sls / trs) * 100 : 0, mls, fcs, ex5, eras, dRet, util: uN ? (uSum / uN) * 100 : 0 };
}

console.log(`=== PHASE 94B: ${(totalBars / 1e6).toFixed(2)}M REAL 1m BARS — CVD MODE SHOWDOWN ===`);
console.log('Counts:', JSON.stringify(counts));

const BOOKS = [
  ['PHYS_10S (SL8/50)',       { maxOpen: 10, fsPct: 0.10, capPct: 0.10, phys: true }],
  ['SAFE_7Y (10s,3C,Brk)',    { maxOpen: 10, fsPct: 0.10, capPct: 0.10, skipBr: 55, maxCapDay: 3, brk: true }],
  ['SAFE_20S_C5 (5/2.5)',     { maxOpen: 20, fsPct: 0.05, capPct: 0.025, skipBr: 55, brk: true }],
  ['SAFE20_ML_EXIT (+L35)',   { maxOpen: 20, fsPct: 0.05, capPct: 0.025, skipBr: 55, brk: true, fCut5: true, logit: true }],
  ['SAFE_20S_F50 (fl≥50)',    { maxOpen: 20, fsPct: 0.05, capPct: 0.025, skipBr: 55, minFl: 50, brk: true }],
  ['APEX_V2 (5/5, fCut5)',    { maxOpen: 20, fsPct: 0.05, capPct: 0.05, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true }],
  ['APEX_ML_EXIT (V2+L35)',   { maxOpen: 20, fsPct: 0.05, capPct: 0.05, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true, logit: true }],
  ['APEX_V2_PASS25 (maker)',  { maxOpen: 20, fsPct: 0.05, capPct: 0.05, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true, pass25: true }],
  ['APEX_V2_10S (10/10)',     { maxOpen: 10, fsPct: 0.10, capPct: 0.10, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true }]
];

const byMode = {};
for (const [md, flag] of [['PROXY (100% candle-proxy)', 'P'], ['LIVE70 (70% proxy + 30% taker)', 'L'], ['TAKER (100% takerBuy)', 'T']]) {
  const evs = events.filter((e) => e.m.includes(flag));
  console.log(`\n=== MODE: ${md} (${evs.length} raw events) ===`);
  byMode[flag] = {};
  for (const [nm, cfg] of BOOKS) {
    const g0 = runBook(evs, cfg, 0), g20 = runBook(evs, cfg, 20);
    byMode[flag][nm] = { g0, g20 };
    console.log(`  ${nm.padEnd(25)} | G0:$${g0.eq.toFixed(0).padStart(4)}(D${g0.dd.toFixed(0).padStart(2)}%,SR${g0.sr.toFixed(2)},n${String(g0.trs).padStart(3)},S${g0.slPct.toFixed(0).padStart(2)}%,u${g0.util.toFixed(1)}) | G20:$${g20.eq.toFixed(0).padStart(4)} | x$${g0.ex5.toFixed(0).padStart(4)} ${g0.eras}${g0.mls ? ` [ML:${g0.mls}]` : ''}`);
  }
}

function summ(lbl, rs) {
  let e = 10000, pk = 10000, dd = 0, w = 0;
  for (const r of rs) { const rr = Math.max(-0.99, r); w = Math.min(w, rr); e *= (1 + rr); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100;
  const sr = std(rs) > 0 ? (mean(rs) / std(rs)) * Math.sqrt(365) : 0;
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | CAGR ${cagr.toFixed(0).padStart(4)}% | DD ${dd.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${(cagr / Math.max(0.1, dd)).toFixed(2).padStart(5)}`);
}
const maxFlByDay = new Map();
for (const e of events) { const d = new Date(e.ts).toISOString().slice(0, 10); maxFlByDay.set(d, Math.max(maxFlByDay.get(d) || 0, e.fl)); }
const dyn = (rA, cW = 0.90, pW = 0.50, thr = 40) => v5Ret.map((v, i) => { const pf = i > 0 ? (maxFlByDay.get(days[i - 1]) || 0) : 0; const w = pf >= thr ? pW : cW; return w * v + (1 - w) * rA[i]; });

for (const [md, flag] of [['PROXY', 'P'], ['LIVE70', 'L']]) {
  console.log(`\n=== V5 + A-LAB (${md}, 18M REAL 1m, $10k START, G0 / G20) ===`);
  summ('100% V5 (solo)', v5Ret);
  for (const gk of ['g0', 'g20']) {
    console.log(`  -- ${gk.toUpperCase()} --`);
    summ(`50/50 V5 + PHYS_10S (SL8/50)`, v5Ret.map((v, i) => 0.5 * v + 0.5 * byMode[flag]['PHYS_10S (SL8/50)'][gk].dRet[i]));
    summ(`50/50 V5 + APEX_ML_EXIT`,     v5Ret.map((v, i) => 0.5 * v + 0.5 * byMode[flag]['APEX_ML_EXIT (V2+L35)'][gk].dRet[i]));
    summ(`80/20 V5 + APEX_ML_EXIT`,     v5Ret.map((v, i) => 0.8 * v + 0.2 * byMode[flag]['APEX_ML_EXIT (V2+L35)'][gk].dRet[i]));
    summ(`DYN 90/50 V5+APEX_ML (fl≥40)`, dyn(byMode[flag]['APEX_ML_EXIT (V2+L35)'][gk].dRet, 0.9, 0.5, 40));
    summ(`DYN 90/50 V5+APEX10S (fl≥40)`, dyn(byMode[flag]['APEX_V2_10S (10/10)'][gk].dRet, 0.9, 0.5, 40));
    summ(`100%V5 + 100%APEX_ML [OVLY]`,  v5Ret.map((v, i) => v + byMode[flag]['APEX_ML_EXIT (V2+L35)'][gk].dRet[i]));
  }
}

console.log('\n=== ALL 4 CORE STATES (12h-DEDUPED) ON REAL 1m: `PROXY` vs `LIVE70` ===');
for (const [md, flag] of [['PROXY', 'P'], ['LIVE70', 'L']]) {
  console.log(`\n[${md}]`);
  for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT', 'STRONG_LONG']) {
    const last = new Map(), arr = [];
    for (const e of events) { if (e.code !== code || !e.m.includes(flag)) continue; if (e.ts - (last.get(e.sym) || 0) < 12 * HOUR_MS) continue; last.set(e.sym, e.ts); arr.push(e); }
    const show = (lbl, sub, inv = false) => {
      if (sub.length < 5) return;
      const r0 = sub.map((x) => inv ? -x.g0[0] - 0.24 : x.g0[0]);
      const r20 = sub.map((x) => inv ? -x.g0[0] - 0.24 : x.g20[0]);
      const wr = r0.filter((x) => x > 0).length / r0.length * 100;
      console.log(`  ${code.slice(0, 6)} ${lbl.padEnd(22)} | n=${String(sub.length).padStart(3)} | WR ${wr.toFixed(1).padStart(4)}% | avg0 ${mean(r0) >= 0 ? '+' : ''}${mean(r0).toFixed(2)}% | avg20 ${mean(r20) >= 0 ? '+' : ''}${mean(r20).toFixed(2)}%`);
    };
    show('ALL', arr);
    show('INVERTED', arr, true);
    show('fund<0', arr.filter((x) => x.fundBps < 0));
    show('oi4h<0', arr.filter((x) => x.oic < 0));
    show('br<30', arr.filter((x) => x.br < 30));
    show('fl>=50', arr.filter((x) => x.fl >= 50));
    show('fl>=50 & chg<=-20', arr.filter((x) => x.fl >= 50 && x.chg <= -20));
  }
}
