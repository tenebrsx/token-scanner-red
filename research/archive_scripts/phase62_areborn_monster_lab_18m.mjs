/**
 * PHASE 62 — `A-REBORN` MONSTER OPTIMIZATION LAB (`18M`, `2,210` EVENTS, `H2_25 | H1_26 | H2_26`)
 * Completely isolated from `P1`, `U1`, `ml_dataset`, and frozen `Wallet A`!
 *
 * Tests 4 high-leverage upgrades strictly on `A-REBORN`'s core strategies (`FS48` + `CAP48`):
 *   A. Dynamic exits on `48h`: fixed TP (25/40/60/80%), V5 rv20 TP, MFE trailing stop
 *      (activate 15/25/35%, giveback 10/15/20%), BE ratchet, hold plateau (12..72h)
 *   B. Sizing & slot architecture: fixed $100 vs compounded % equity, maxOpen 10/15/20/25
 *      (solves single-day crash saturation!), separate FS/CAP leverage (1x/1.5x/2x, 0 liqs!)
 *   C. Smooth feature plateaus on `FS48` (`fund < 0`) and `CAP48` (`oi < 0`)
 *   D. Purged 3-fold `MoE GBDT` meta-sizer (`1.0x / 0.5x / skip`, NO UTC, de-clustered!)
 *      trained directly on `FS48` and `CAP48` (`SL6 cap35%`)!
 */
import fs from 'node:fs/promises';
const { events } = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json', 'utf8'));
const v5Raw = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json', 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const allDays = [...v5ByDay.keys()].sort();
const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);
const HALVES = ['H2_25', 'H1_26', 'H2_26'];
const QS = ['2025Q3', '2025Q4', '2026Q1', '2026Q2', '2026Q3', '2026Q4'];
const BAR_MS = 15 * 60_000, PURGE_MS = 72 * 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
const qKey = (ts) => { const d = new Date(ts); return `${d.getUTCFullYear()}Q${Math.floor(d.getUTCMonth() / 3) + 1}`; };

function simLeg(ev, {
  bars = 192,
  slAtr = 6,
  slCapPct = 0.35,
  fixedTpPct = 0,     // e.g. 0.40 = +40% limit TP
  v5TpMult = 0,       // e.g. 6 = clamp(6*rv20, 15%, 60%)
  beAtPct = 0,        // move SL to entry after fav >= beAtPct
  trailActPct = 0,    // activate giveback trail after fav >= trailActPct
  trailGivePct = 0.15,// exit if price pulls back trailGivePct from peak
  stopSlipPct = 0.20,
  feeRtPct = 0.12
} = {}) {
  const entry = ev.nextOpen; if (!(entry > 0) || !ev.fwd?.length) return null;
  const isShort = ev.dir === 'SHORT';
  const atr = ev.atr || entry * 0.015;
  const dist = Math.min(entry * slCapPct, Math.max(entry * 0.02, atr * slAtr));
  let curSl = isShort ? entry + dist : entry - dist;
  const tpPct = fixedTpPct > 0 ? fixedTpPct : (v5TpMult > 0 ? Math.max(0.15, Math.min(0.60, ((ev.v5?.rv20Pct || 5) * v5TpMult) / 100)) : 0);
  const tpPx = tpPct > 0 ? (isShort ? entry * (1 - tpPct) : entry * (1 + tpPct)) : 0;

  let xp = entry, cf = 0, exitIdx = Math.min(bars, ev.fwd.length) - 1, maxFav = 0, beDone = false, reason = 'TIME';
  const lim = Math.min(bars, ev.fwd.length);
  for (let f = 0; f < lim; f++) {
    const [o, hi, lo, cl, bf] = ev.fwd[f]; cf += bf;
    // Check hard/trailing SL first (strict anti-optimism!)
    if (isShort ? hi >= curSl : lo <= curSl) {
      const fill = isShort ? Math.max(curSl, o) : Math.min(curSl, o);
      xp = isShort ? fill * (1 + stopSlipPct / 100) : fill * (1 - stopSlipPct / 100);
      reason = beDone ? 'TRAIL/BE' : 'SL'; exitIdx = f; break;
    }
    if (tpPx > 0 && (isShort ? lo <= tpPx : hi >= tpPx)) { xp = tpPx; reason = 'TP'; exitIdx = f; break; }
    // Update fav using bar close (strictly causal for next bar's stop ratchet!)
    const favCl = isShort ? (entry - cl) / entry : (cl - entry) / entry;
    if (favCl > maxFav) maxFav = favCl;
    if (beAtPct > 0 && !beDone && maxFav >= beAtPct) { curSl = entry; beDone = true; }
    if (trailActPct > 0 && maxFav >= trailActPct) {
      const trailLv = isShort ? entry * (1 - (maxFav - trailGivePct)) : entry * (1 + (maxFav - trailGivePct));
      if ((isShort && trailLv < curSl && trailLv > cl) || (!isShort && trailLv > curSl && trailLv < cl)) {
        curSl = trailLv; beDone = true;
      }
    }
    if (f === lim - 1) xp = cl;
  }
  const g = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100;
  const fund = isShort ? cf * 100 : -cf * 100;
  const fee = reason === 'TP' ? (feeRtPct - 0.03) : feeRtPct;
  return { r: g + fund - fee, exitTs: ev.ts + (exitIdx + 1) * BAR_MS, reason };
}

function runSuite(label, fsCfg, capCfg, {
  maxOpen = 10,
  pctEq = 0,          // 0 = fixed $100
  fsLev = 1,
  capLev = 1,
  symCdHrs = 0,
  fsFilter = (e) => e.fundRate < 0,
  capFilter = (e) => e.oiChg4h < 0,
  sizeMultFn = null,
  stopSlipPct = 0.20,
  feeRtPct = 0.12,
  printQ = false
} = {}) {
  let eq = 1000, pk = 1000, dd = 0, pkMtm = 1000, ddMtm = 0, liqs = 0, maxG = 0;
  const open = [], closed = [], act = new Set(), cd = new Map(), dailyUsd = new Map();
  const flush = (ts) => {
    let mtm = 0;
    for (let i = open.length - 1; i >= 0; i--) {
      const o = open[i];
      if (o.exitTs <= ts) {
        eq += o.pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100);
        const dk = new Date(o.exitTs).toISOString().slice(0, 10);
        dailyUsd.set(dk, (dailyUsd.get(dk) || 0) + o.pnl);
        if (symCdHrs > 0) cd.set(o.sym, o.exitTs + symCdHrs * 3_600_000);
        act.delete(o.sym); closed.push(o); open.splice(i, 1);
      } else {
        const bi = Math.min(o.fwd.length - 1, Math.max(0, Math.floor((ts - o.ts) / BAR_MS)));
        const px = o.isShort ? o.fwd[bi][1] : o.fwd[bi][2];
        mtm += Math.max(-o.margin, o.notional * (o.isShort ? (o.entry - px) / o.entry : (px - o.entry) / o.entry));
      }
    }
    const curM = eq + mtm; pkMtm = Math.max(pkMtm, curM); ddMtm = Math.max(ddMtm, (pkMtm - curM) / pkMtm * 100);
  };
  for (const ev of events) {
    flush(ev.ts);
    const isFs = ev.code === 'FLIP_SHORT' && fsFilter(ev);
    const isCap = ev.code === 'CAPITULATION_FLIP' && capFilter(ev);
    if ((!isFs && !isCap) || act.has(ev.sym) || open.length >= maxOpen) continue;
    if (symCdHrs > 0 && (cd.get(ev.sym) || 0) > ev.ts) continue;
    const sMult = sizeMultFn ? sizeMultFn(ev) : 1.0;
    if (sMult <= 0) continue;
    const out = simLeg(ev, { ...(isFs ? fsCfg : capCfg), stopSlipPct, feeRtPct });
    if (!out) continue;
    const baseMargin = pctEq > 0 ? eq * pctEq : 100;
    const margin = baseMargin * sMult;
    const used = open.reduce((s, o) => s + o.margin, 0);
    if (margin < 10 || eq - used < margin) continue;
    const notional = margin * (isFs ? fsLev : capLev);
    let pnl = notional * (out.r / 100);
    if (pnl <= -margin) { pnl = -margin; liqs++; }
    act.add(ev.sym);
    open.push({ sym: ev.sym, day: new Date(ev.ts).toISOString().slice(0, 10), q: qKey(ev.ts), half: ev.half, ts: ev.ts, exitTs: out.exitTs, entry: ev.nextOpen, isShort: ev.dir === 'SHORT', fwd: ev.fwd, margin, notional, pnl, r: out.r });
    maxG = Math.max(maxG, open.reduce((s, o) => s + o.notional, 0) / eq);
  }
  flush(Date.UTC(2027, 0, 1));
  const byH = HALVES.map((h) => closed.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0));
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const top3C = [...byC.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const byD = new Map(); for (const t of closed) byD.set(t.day, (byD.get(t.day) || 0) + t.pnl);
  const top3D = [...byD.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, x) => s + x, 0);
  const gP = closed.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const gN = Math.abs(closed.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
  const dRet = allDays.map((d) => (dailyUsd.get(d) || 0) / 1000);
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const cal = ddMtm > 0 ? (((eq / 1000) ** (365 / 542) - 1) * 100) / ddMtm : 0;
  console.log(`${label.padEnd(36)} | $${eq.toFixed(0).padStart(5)} | MTM ${ddMtm.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2).padStart(4)} | Cal ${cal.toFixed(2).padStart(5)} | PF ${(gN>0?gP/gN:0).toFixed(2)} | tr=${String(closed.length).padStart(3)} liq=${liqs} g=${maxG.toFixed(2)}x | [${byH.map((v)=>v.toFixed(0)).join('/')}] | ex3C $${(eq-1000-top3C).toFixed(0)} | ex3D $${(eq-1000-top3D).toFixed(0)}`);
  if (printQ) console.log('   Q:', QS.map((q) => `${q}:$${closed.filter((t) => t.q === q).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join(' | '));
  return dRet;
}

console.log('=== PHASE 62A: DYNAMIC EXITS, TRAILING & HOLD PLATEAUS (fixed $100, 1x, SL6 cap35%) ===');
const B = { bars: 192, slAtr: 6, slCapPct: 0.35 };
runSuite('BASE: FS48 + CAP48 (NO-TP)', B, B, { printQ: true });
for (const tp of [0.25, 0.40, 0.60, 0.80, 1.00]) {
  runSuite(`Fixed TP +${(tp*100).toFixed(0)}% (both)`, { ...B, fixedTpPct: tp }, { ...B, fixedTpPct: tp });
}
runSuite('V5 rv20 TP (6x rv20, both)', { ...B, v5TpMult: 6 }, { ...B, v5TpMult: 6 });
runSuite('V5 rv20 TP (8x rv20, both)', { ...B, v5TpMult: 8 }, { ...B, v5TpMult: 8 });
runSuite('BE ratchet @ +15% (both)', { ...B, beAtPct: 0.15 }, { ...B, beAtPct: 0.15 });
runSuite('BE ratchet @ +25% (both)', { ...B, beAtPct: 0.25 }, { ...B, beAtPct: 0.25 });
runSuite('Trail +20% act / 10% give', { ...B, trailActPct: 0.20, trailGivePct: 0.10 }, { ...B, trailActPct: 0.20, trailGivePct: 0.10 });
runSuite('Trail +25% act / 12% give', { ...B, trailActPct: 0.25, trailGivePct: 0.12 }, { ...B, trailActPct: 0.25, trailGivePct: 0.12 });
runSuite('Trail +30% act / 15% give', { ...B, trailActPct: 0.30, trailGivePct: 0.15 }, { ...B, trailActPct: 0.30, trailGivePct: 0.15 });
runSuite('Trail +35% act / 15% give', { ...B, trailActPct: 0.35, trailGivePct: 0.15 }, { ...B, trailActPct: 0.35, trailGivePct: 0.15 });
runSuite('Hold plateau: 24h / 24h', { ...B, bars: 96 }, { ...B, bars: 96 });
runSuite('Hold plateau: 36h / 36h', { ...B, bars: 144 }, { ...B, bars: 144 });
runSuite('Hold plateau: 60h / 60h', { ...B, bars: 240 }, { ...B, bars: 240 });
runSuite('Hold plateau: 72h / 72h', { ...B, bars: 288 }, { ...B, bars: 288 });
runSuite('Asym: FS 48h NO-TP + CAP 60h NO-TP', B, { ...B, bars: 240 });
runSuite('Asym: FS 48h TP60 + CAP 60h Tr30/15', { ...B, fixedTpPct: 0.60 }, { ...B, bars: 240, trailActPct: 0.30, trailGivePct: 0.15 });

console.log('\n=== PHASE 62B: SLOT COUNT (CRASH SATURATION!), COOLDOWN & COMPOUNDING ===');
runSuite('Fixed $100, maxOpen=10 (base)', B, B, { maxOpen: 10 });
runSuite('Comp 10%, maxOpen=10 (1x)', B, B, { maxOpen: 10, pctEq: 0.10 });
runSuite('Comp 6.67%, maxOpen=15 (1x)', B, B, { maxOpen: 15, pctEq: 1/15 });
runSuite('Comp 5%, maxOpen=20 (1x)', B, B, { maxOpen: 20, pctEq: 0.05 });
runSuite('Comp 4%, maxOpen=25 (1x)', B, B, { maxOpen: 25, pctEq: 0.04 });
runSuite('Comp 5%, maxOpen=20, Cd24h', B, B, { maxOpen: 20, pctEq: 0.05, symCdHrs: 24 });
runSuite('Comp 5%, maxOpen=20, FS1.5x CAP1x', B, B, { maxOpen: 20, pctEq: 0.05, fsLev: 1.5, capLev: 1 });
runSuite('Comp 5%, maxOpen=20, FS1x CAP1.5x', B, B, { maxOpen: 20, pctEq: 0.05, fsLev: 1, capLev: 1.5 });
runSuite('Comp 5%, maxOpen=20, both 1.5x', B, B, { maxOpen: 20, pctEq: 0.05, fsLev: 1.5, capLev: 1.5 });
runSuite('Comp 5%, maxOpen=20, both 2x', B, B, { maxOpen: 20, pctEq: 0.05, fsLev: 2, capLev: 2 });

console.log('\n=== PHASE 62C: SMOOTH FILTER PLATEAUS ON `FS48` & `CAP48` (maxOpen=20, 5% comp, 1x) ===');
runSuite('RAW: FS(f<0) + CAP(oi<0)', B, B, { maxOpen: 20, pctEq: 0.05 });
runSuite('FS(f<0 & b<=60) + CAP(oi<0)', B, B, { maxOpen: 20, pctEq: 0.05, fsFilter: (e) => e.fundRate < 0 && e.breadth <= 60 });
runSuite('FS(f<0) + CAP(oi<-1%)', B, B, { maxOpen: 20, pctEq: 0.05, capFilter: (e) => e.oiChg4h < -1 });
runSuite('FS(f<0) + CAP(oi<-2%)', B, B, { maxOpen: 20, pctEq: 0.05, capFilter: (e) => e.oiChg4h < -2 });
runSuite('FS(f<0) + CAP(oi<0 & distLow<3)', B, B, { maxOpen: 20, pctEq: 0.05, capFilter: (e) => e.oiChg4h < 0 && e.distLowAtr < 3 });
runSuite('FS(f<0) + CAP(oi<0 & distLow<2)', B, B, { maxOpen: 20, pctEq: 0.05, capFilter: (e) => e.oiChg4h < 0 && e.distLowAtr < 2 });
runSuite('FS(f<0 & f>-15bp) + CAP(oi<0)', B, B, { maxOpen: 20, pctEq: 0.05, fsFilter: (e) => e.fundRate < 0 && e.fundRate * 1e4 > -15 });
runSuite('FS(f<0 & whale<ret) + CAP(oi<0)', B, B, { maxOpen: 20, pctEq: 0.05, fsFilter: (e) => e.fundRate < 0 && e.whale < e.retail });

console.log('\n=== PHASE 62D: PURGED 3-FOLD `MoE GBDT` META-SIZER DIRECTLY ON `A-REBORN 48H` (NO UTC!) ===');
const KEYS = ['score','slDistPct','chg24h','chg72h','logQv24','distLowAtr','distHighAtr','fundBps','oiChg4h','whale','retail','btcChg24','btcChg7d','breadth','v5_cvdZ','v5_clvZ','v5_robz','v5_ret7Z','v5_rv20Pct','whaleMinusRetail'];
const fOf = (e) => ({
  score: e.score, slDistPct: e.slDistPct, chg24h: e.chg24h, chg72h: e.chg72h, logQv24: e.qv24 > 0 ? Math.log10(e.qv24) : NaN,
  distLowAtr: e.distLowAtr, distHighAtr: e.distHighAtr, fundBps: e.fundRate * 1e4, oiChg4h: e.oiChg4h,
  whale: e.whale, retail: e.retail, btcChg24: e.btcChg24, btcChg7d: e.btcChg7d, breadth: e.breadth,
  v5_cvdZ: e.v5?.cvdZ, v5_clvZ: e.v5?.clvZ, v5_robz: e.v5?.robz, v5_ret7Z: e.v5?.ret7Z, v5_rv20Pct: e.v5?.rv20Pct,
  whaleMinusRetail: (Number.isFinite(e.whale) && Number.isFinite(e.retail)) ? e.whale - e.retail : NaN
});
function fitGbdt(X, y, wt, seed) {
  const n = X.length, d = X[0].length; let rng = seed >>> 0; const rand = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296);
  const thrs = Array.from({ length: d }, (_, j) => { const vs = X.map((r) => r[j]).sort((a, b) => a - b); const o = []; for (let q = 1; q <= 9; q++) { const v = vs[Math.floor((q / 10) * (vs.length - 1))]; if (!o.length || v > o.at(-1)) o.push(v); } return o; });
  const wSum = wt.reduce((s, x) => s + x, 0) || n, base = y.reduce((s, yi, i) => s + yi * wt[i], 0) / wSum;
  const pred = new Float64Array(n).fill(base), trees = [];
  for (let t = 0; t < 25; t++) {
    const grad = new Float64Array(n); for (let i = 0; i < n; i++) grad[i] = (y[i] - pred[i]) * wt[i];
    let bg = 1e-9, bj = -1, bt = 0, bl = 0, br = 0;
    for (let j = 0; j < d; j++) { if (rand() > 0.65) continue; for (const thr of thrs[j]) { let gL = 0, wL = 0, cL = 0, gR = 0, wR = 0, cR = 0; for (let i = 0; i < n; i++) { if (X[i][j] <= thr) { gL += grad[i]; wL += wt[i]; cL++; } else { gR += grad[i]; wR += wt[i]; cR++; } } if (cL < 30 || cR < 30) continue; const gain = (gL * gL) / (wL + 25) + (gR * gR) / (wR + 25); if (gain > bg) { bg = gain; bj = j; bt = thr; bl = gL / (wL + 25); br = gR / (wR + 25); } } }
    if (bj < 0) break; trees.push({ j: bj, thr: bt, vL: bl * 0.04, vR: br * 0.04 }); for (let i = 0; i < n; i++) pred[i] += (X[i][bj] <= bt ? bl : br) * 0.04;
  }
  return (x) => { let z = base; for (const tr of trees) z += x[tr.j] <= tr.thr ? tr.vL : tr.vR; return z; };
}
const rebRows = events.filter((e) => (e.code === 'FLIP_SHORT' && e.fundRate < 0) || (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0))
  .map((ev) => ({ ev, f: fOf(ev), out: simLeg(ev, B), day: new Date(ev.ts).toISOString().slice(0, 10) })).filter((r) => r.out);
const metaMap = new Map();
for (const testH of HALVES) {
  const te = rebRows.filter((r) => r.ev.half === testH);
  const minT = Math.min(...te.map((r) => r.ev.ts)), maxT = Math.max(...te.map((r) => r.ev.ts));
  const tr = rebRows.filter((r) => r.ev.half !== testH && (r.ev.ts < minT - PURGE_MS || r.ev.ts > maxT + PURGE_MS));
  for (const st of ['FLIP_SHORT', 'CAPITULATION_FLIP']) {
    const trS = tr.filter((r) => r.ev.code === st), teS = te.filter((r) => r.ev.code === st);
    if (trS.length < 40 || !teS.length) continue;
    const med = KEYS.map((k) => { const vs = trS.map((r) => r.f[k]).filter(Number.isFinite); return vs.length ? median(vs) : 0; });
    const mkX = (arr) => arr.map((r) => KEYS.map((k, j) => Number.isFinite(r.f[k]) ? r.f[k] : med[j]));
    const cnt = new Map(); for (const r of trS) cnt.set(r.day, (cnt.get(r.day) || 0) + 1);
    const wt = trS.map((r) => 1 / Math.sqrt(cnt.get(r.day) || 1));
    const Xtr = mkX(trS);
    const fns = Array.from({ length: 10 }, (_, s) => fitGbdt(Xtr, trS.map((r) => Math.max(-25, Math.min(40, r.out.r)) / 10), wt, (s + 1) * 53 + st.length));
    const trP = Xtr.map((x) => mean(fns.map((fn) => fn(x)))).sort((a, b) => a - b);
    const p30 = trP[Math.floor(trP.length * 0.30)], p65 = trP[Math.floor(trP.length * 0.65)];
    const Xte = mkX(teS);
    teS.forEach((r, i) => {
      const sc = mean(fns.map((fn) => fn(Xte[i])));
      metaMap.set(`${r.ev.sym}:${r.ev.ts}`, sc >= p65 ? 1.5 : (sc >= p30 ? 1.0 : 0.0));
    });
  }
}
runSuite('RAW 1.0x (maxOpen=20, 5% comp)', B, B, { maxOpen: 20, pctEq: 0.05 });
runSuite('META-SIZER (1.5 / 1.0 / 0 skip)', B, B, { maxOpen: 20, pctEq: 0.05, sizeMultFn: (e) => metaMap.get(`${e.sym}:${e.ts}`) ?? 1 });
runSuite('META-SKIP ONLY (1.0 / 0 skip)', B, B, { maxOpen: 20, pctEq: 0.05, sizeMultFn: (e) => (metaMap.get(`${e.sym}:${e.ts}`) ?? 1) > 0 ? 1 : 0 });
runSuite('META-SIZER TORT (0.25%+45bp)', B, B, { maxOpen: 20, pctEq: 0.05, sizeMultFn: (e) => metaMap.get(`${e.sym}:${e.ts}`) ?? 1, stopSlipPct: 0.45, feeRtPct: 0.25 });
runSuite('RAW TORT (0.25%+45bp)', B, B, { maxOpen: 20, pctEq: 0.05, stopSlipPct: 0.45, feeRtPct: 0.25 });
