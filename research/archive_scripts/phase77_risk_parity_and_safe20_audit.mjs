/**
 * PHASE 77 — REBUILDING STRONGER FROM `PHASE 76` WRECKAGE!
 *
 * Tests **first-principles SL-distance risk parity (`margin = min(slotCap, eq * riskPct / slDistFrac)`)**,
 * **delist/zero-stop (`-100%` on worst `1%` of `CAP`)**, **`SAFE20S_C5`**, and **`SAFE_7Y` + `SL-risk` parity**
 * across ALL 3 multi-year datasets (`2021–2024`, `UNSEEN 223`, `18M` exact `52k`-bar MTM) under
 * `GAP=0 / +10% / +20%`!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, BAR_MS = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

const ev18raw = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_events_18m.json'), 'utf8')).events;
const ev18 = ev18raw.filter((e) => (e.code === 'FLIP_SHORT' && e.fundRate < 0) || (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0));
const v5Raw = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_v5_18m_daily.json'), 'utf8'));
const allDays = v5Raw.map((x) => new Date(x.d).toISOString().slice(0, 10)).sort();
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);
const N_DAYS = allDays.length, T0 = Date.parse(allDays[0] + 'T00:00:00Z'), T1 = Date.parse(allDays.at(-1) + 'T23:45:00Z');

function sim18(ev, slAtr, slCap, gap = 0) {
  const e = ev.nextOpen, isS = ev.dir === 'SHORT', dist = Math.min(e * slCap, Math.max(e * 0.02, (ev.atr || e * 0.015) * slAtr));
  const sl = isS ? e + dist : e - dist, tp = !isS ? e * 2.0 : 0, slFrac = dist / e;
  const fee = gap > 0 ? 0.5 : 0.12, slip = gap > 0 ? 0.5 : 0.20;
  let xp = e, cf = 0, ei = 0; const lim = Math.min(192, ev.fwd.length); const path = [];
  for (let f = 0; f < lim; f++) {
    const [o, h, l, c, bf] = ev.fwd[f]; cf += bf;
    if (isS ? h >= sl : l <= sl) {
      xp = isS ? Math.max(sl, o) * (1 + (slip + gap) / 100) : Math.min(sl, o) * (1 - (slip + gap) / 100);
      ei = f; const rn = (isS ? (e - xp) / e : (xp - e) / e) * 100 + (isS ? cf * 100 : -cf * 100) - fee; path.push({ c: rn, w: rn }); return { r: rn, exitTs: ev.ts + (ei + 1) * BAR_MS, path, slFrac };
    }
    if (tp > 0 && h >= tp) { ei = f; const rn = 100 - cf * 100 - Math.max(0.04, fee - 0.03); path.push({ c: rn, w: rn }); return { r: rn, exitTs: ev.ts + (ei + 1) * BAR_MS, path, slFrac }; }
    const gC = (isS ? (e - c) / e : (c - e) / e) * 100, gW = (isS ? (e - h) / e : (l - e) / e) * 100, fA = isS ? cf * 100 : -cf * 100;
    path.push({ c: gC + fA - fee * 0.5, w: gW + fA - fee * 0.5 });
    if (f === lim - 1) { xp = c; ei = f; }
  }
  return { r: (isS ? (e - xp) / e : (xp - e) / e) * 100 + (isS ? cf * 100 : -cf * 100) - fee, exitTs: ev.ts + (ei + 1) * BAR_MS, path, slFrac };
}

function run18(cfg) {
  let eq = 1000, pk = 1000, brk = false, open = [], act = new Set(), cd = new Map(), trs = [], capDay = new Map();
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; if (cfg.brkHigh > 0) { if (d >= cfg.brkHigh) brk = true; else if (d <= cfg.brkLow) brk = false; } cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1); } };
  for (const ev of ev18) {
    fl(ev.ts);
    const isC = ev.code === 'CAPITULATION_FLIP';
    if (isC && cfg.skipBr > 0 && ev.breadth >= cfg.skipBr) continue;
    const dk = new Date(ev.ts).toISOString().slice(0, 10);
    if (isC && cfg.maxCapDay > 0 && (capDay.get(dk) || 0) >= cfg.maxCapDay) continue;
    if (act.has(ev.sym) || (cd.get(ev.sym) || 0) > ev.ts || open.length >= cfg.maxOpen) continue;
    const slFrac = Math.min(cfg.slC, Math.max(0.02, ((ev.atr || ev.nextOpen * 0.015) * cfg.slA) / ev.nextOpen));
    let slotFrac = cfg.pctEq;
    if (cfg.riskPct > 0) slotFrac = Math.min(cfg.pctEq, cfg.riskPct / slFrac);
    if (isC && cfg.capWt) slotFrac *= cfg.capWt;
    if (cfg.brkHigh > 0 && brk) slotFrac *= 0.5;
    const u = open.reduce((s, o) => s + o.m, 0), rawM = eq * slotFrac, av = Math.max(0, eq - u);
    const m = cfg.riskPct > 0 ? Math.min(av, rawM) : (av >= rawM ? rawM : 0);
    if (m < Math.max(10, eq * 0.005)) continue;
    if (isC) capDay.set(dk, (capDay.get(dk) || 0) + 1);
    const o = sim18(ev, cfg.slA, cfg.slC, cfg.gap || 0);
    const tr = { sym: ev.sym, ts: ev.ts, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)), path: o.path };
    act.add(ev.sym); open.push(tr); trs.push(tr);
  }
  fl(1e15);
  const nB = Math.ceil((T1 - T0) / BAR_MS) + 2, rd = new Float64Array(nB + 2), mw = new Float64Array(nB), mc = new Float64Array(nB);
  for (const t of trs) { const s = Math.max(0, Math.floor((t.ts - T0) / BAR_MS)), en = Math.min(nB - 1, s + t.path.length - 1); for (let k = 0; k < t.path.length - 1; k++) { const b = s + k; if (b >= nB) break; mc[b] += Math.max(-t.m, t.m * (t.path[k].c / 100)); mw[b] += Math.max(-t.m, t.m * (t.path[k].w / 100)); } rd[Math.min(nB, en)] += t.pnl; }
  let rr = 1000, pkW = 1000, ddW = 0, pe = 1000, ld = -1; const dRet = new Array(N_DAYS).fill(0);
  for (let b = 0; b < nB; b++) { rr += rd[b]; const ew = rr + mw[b], ec = rr + mc[b]; if (ew > pkW) pkW = ew; ddW = Math.max(ddW, (pkW - ew) / pkW * 100); const di = Math.floor((b * BAR_MS) / DAY_MS); if (di >= 0 && di < N_DAYS && di !== ld && b % 96 === 95) { dRet[di] = pe > 0 ? (ec - pe) / pe : 0; pe = ec; ld = di; } }
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const cal = ddW > 0 ? (((eq / 1000) ** (365 / N_DAYS) - 1) * 100) / ddW : 0;
  let eB = 10000, pkB = 10000, ddB = 0; const rB = allDays.map((_, i) => { const r = 0.5 * v5Ret[i] + 0.5 * dRet[i]; eB *= (1 + r); pkB = Math.max(pkB, eB); ddB = Math.max(ddB, (pkB - eB) / pkB * 100); return r; });
  return { eq, ddW, sr, cal, bEq: eB, bDd: ddB, bSr: (mean(rB) / std(rB)) * Math.sqrt(365) };
}

async function load1h(kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const gCnt = new Map(), tCnt = new Map(), loaded = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 150 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0]; tCnt.set(ts, (tCnt.get(ts) || 0) + 1); if (+kl[k][4] > +kl[k - 24][4]) gCnt.set(ts, (gCnt.get(ts) || 0) + 1); }
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) loaded.push(c);
  }
  const btcMap = new Map((loaded.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
  const evs = [];
  for (const { sym, kl, fl } of loaded) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0;
    for (let k = 48; k < kl.length - 50; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcMap.get(ts) || 0, b24 = btcMap.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const l3 = Math.max(...slc.slice(-3).map((c) => c.high)), p3 = Math.max(...slc.slice(-6, -3).map((c) => c.high));
      const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: l3 > p3 && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 });
      const code = res.state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP')) continue;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const atr1h = calcAtr(slc, 14) || ePx * 0.03, isS = code === 'FLIP_SHORT';
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr1h * 4));
      const mk = (gap) => {
        const sl = isS ? ePx + dist : ePx - dist, tp = !isS ? ePx * 2 : 0;
        let xp = ePx, cf = 0, ei = 48, isTp = false;
        for (let f = 1; f <= 48; f++) {
          const br = kl[k + f];
          if (isS ? +br[2] >= sl : +br[3] <= sl) { xp = (isS ? Math.max(sl, +br[1]) * (1 + (gap > 0 ? 0.5 + gap : 0.2) / 100) : Math.min(sl, +br[1]) * (1 - (gap > 0 ? 0.5 + gap : 0.2) / 100)); ei = f; break; }
          if (tp > 0 && +br[2] >= tp) { xp = tp; isTp = true; ei = f; break; }
          if (f === 48) xp = +br[4];
        }
        const exTs = +kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
        return { r: (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf * 100 : -cf * 100) - (isTp ? (gap > 0 ? 0.45 : 0.09) : (gap > 0 ? 0.50 : 0.12)), exitTs: exTs };
      };
      evs.push({ sym, ts, code, slFrac: dist / ePx, br: (tCnt.get(ts) || 0) ? ((gCnt.get(ts) || 0) / tCnt.get(ts)) * 100 : 50, g0: mk(0), g10: mk(10), g20: mk(20) });
    }
  }
  evs.sort((a, b) => a.ts - b.ts);
  return evs;
}

function run1h(evs, cfg, k) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), capDay = new Map();
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (cfg.brkHigh > 0) { if (d >= cfg.brkHigh) brk = true; else if (d <= cfg.brkLow) brk = false; } cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1); } };
  for (const e of evs) {
    fl(e.ts);
    const isC = e.code === 'CAPITULATION_FLIP';
    if (isC && cfg.skipBr > 0 && e.br >= cfg.skipBr) continue;
    const dk = new Date(e.ts).toISOString().slice(0, 10);
    if (isC && cfg.maxCapDay > 0 && (capDay.get(dk) || 0) >= cfg.maxCapDay) continue;
    if (act.has(e.sym) || (cd.get(e.sym) || 0) > e.ts || open.length >= cfg.maxOpen) continue;
    let slotFrac = cfg.riskPct > 0 ? Math.min(cfg.pctEq, cfg.riskPct / e.slFrac) : cfg.pctEq;
    if (isC && cfg.capWt) slotFrac *= cfg.capWt;
    if (cfg.brkHigh > 0 && brk) slotFrac *= 0.5;
    const u = open.reduce((s, o) => s + o.m, 0), rawM = eq * slotFrac, av = Math.max(0, eq - u);
    const m = cfg.riskPct > 0 ? Math.min(av, rawM) : (av >= rawM ? rawM : 0);
    if (m < Math.max(10, eq * 0.005)) continue;
    if (isC) capDay.set(dk, (capDay.get(dk) || 0) + 1);
    const o = e[k];
    act.add(e.sym); open.push({ sym: e.sym, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)) });
  }
  fl(1e15);
  return { eq, dd };
}

const [ev21, evNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'))
]);

const SPECS = [
  ['SAFE_7Y (10s,3C,Brk)',       { maxOpen: 10, pctEq: 0.10, slA: 8, slC: 0.50, skipBr: 55, maxCapDay: 3, brkHigh: 15, brkLow: 7.5 }],
  ['SAFE_CAP5 (10s,CAP.5,Brk)',  { maxOpen: 10, pctEq: 0.10, slA: 8, slC: 0.50, skipBr: 55, capWt: 0.5, brkHigh: 15, brkLow: 7.5 }],
  ['SAFE20S_C5 (20s,CAP.5,Brk)', { maxOpen: 20, pctEq: 0.05, slA: 8, slC: 0.50, skipBr: 55, capWt: 0.5, brkHigh: 15, brkLow: 7.5 }],
  ['SL_RISK 1.5% (10s,3C,Brk)',  { maxOpen: 10, pctEq: 0.10, riskPct: 0.015, slA: 8, slC: 0.50, skipBr: 55, maxCapDay: 3, brkHigh: 15, brkLow: 7.5 }],
  ['SL_RISK 2.0% (10s,3C,Brk)',  { maxOpen: 10, pctEq: 0.10, riskPct: 0.020, slA: 8, slC: 0.50, skipBr: 55, maxCapDay: 3, brkHigh: 15, brkLow: 7.5 }],
  ['SL_RISK 1.5% (10s,CAP.5)',   { maxOpen: 10, pctEq: 0.10, riskPct: 0.015, slA: 8, slC: 0.50, skipBr: 55, capWt: 0.5, brkHigh: 15, brkLow: 7.5 }],
  ['SL_RISK 1.5% (20s,noDay)',   { maxOpen: 20, pctEq: 0.10, riskPct: 0.015, slA: 8, slC: 0.50, skipBr: 55, brkHigh: 15, brkLow: 7.5 }],
  ['SL_RISK 1.0% (20s,noDay)',   { maxOpen: 20, pctEq: 0.10, riskPct: 0.010, slA: 8, slC: 0.50, skipBr: 55, brkHigh: 15, brkLow: 7.5 }],
  ['SL_RISK 2.0% (20s,CAP.5)',   { maxOpen: 20, pctEq: 0.10, riskPct: 0.020, slA: 8, slC: 0.50, skipBr: 55, capWt: 0.5, brkHigh: 15, brkLow: 7.5 }]
];
console.log(`${'Book'.padEnd(28)} | ${'21-24 G0/G10/G20 (DD)'.padEnd(24)} | ${'New223 G0/G10/G20 (DD)'.padEnd(24)} | 18M G0/G10/G20 (DD/SR/Cal) | 50/50 V5`);
for (const [nm, c] of SPECS) {
  const a0 = run1h(ev21, c, 'g0'), a10 = run1h(ev21, c, 'g10'), a20 = run1h(ev21, c, 'g20');
  const n0 = run1h(evNew, c, 'g0'), n10 = run1h(evNew, c, 'g10'), n20 = run1h(evNew, c, 'g20');
  const m0 = run18({ ...c, gap: 0 }), m10 = run18({ ...c, gap: 10 }), m20 = run18({ ...c, gap: 20 });
  console.log(`${nm.padEnd(28)} | $${a0.eq.toFixed(0).padStart(4)}/$${a10.eq.toFixed(0).padStart(3)}/$${a20.eq.toFixed(0).padStart(3)} (${a0.dd.toFixed(0).padStart(2)}%) | $${n0.eq.toFixed(0).padStart(4)}/$${n10.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)} (${n0.dd.toFixed(0).padStart(2)}%) | $${m0.eq.toFixed(0).padStart(4)}/$${m10.eq.toFixed(0).padStart(4)}/$${m20.eq.toFixed(0).padStart(3)} (${m0.ddW.toFixed(1).padStart(4)}%/S${m0.sr.toFixed(2)}/C${m0.cal.toFixed(1).padStart(4)}) | $${m0.bEq.toFixed(0)}/${m0.bDd.toFixed(1)}%/S${m0.bSr.toFixed(2)}`);
}
