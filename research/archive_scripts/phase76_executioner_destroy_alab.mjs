/**
 * PHASE 76 — EXECUTIONER DESTRUCTION SUITE FOR `WALLET A-LAB` (`11` BOOKS)
 *
 * BOMB A: Empirical Type-I false-promotion rate (`H0: E[r]=0`) of live Gaussian Wald `SPRT`
 *         under REAL fat-tailed, skewed (`skew=+3.4`, `kurtosis=22..67`) `PRO_10S` & `SAFE_7Y`
 *         daily returns (`5,000` bootstrap paths!) vs Winsorized / Lagged-σ / Anytime-Valid E-Process!
 * BOMB B: `GAP=0%` vs `GAP=+10%` vs `GAP=+20%` (`Luna/FTX` halt gap!) across ALL 3 blind/real
 *         datasets (`2021–2024`, `UNSEEN 223`, `18M`) + `SAFE_7Y_SL6` vs `SAFE_CAP5_SL6` vs `PRO 5%x20s`!
 *         Prints worst-5 single trades in `2021-2024` and `18M`!
 * BOMB C: Honest Deflated Sharpe Ratio (`DSR`) assuming `N = 60` effective trials!
 * BOMB D: Slot-utilization & stub-margin audit on `PHYS_10S` vs `SAFE_CAP5`!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';
import { computeWaldSprt } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletALab.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, BAR_MS = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { const m = mean(a), s = std(a); return s > 0 ? mean(a.map((x) => ((x - m) / s) ** 3)) : 0; };
const kurt = (a) => { const m = mean(a), s = std(a); return s > 0 ? mean(a.map((x) => ((x - m) / s) ** 4)) : 0; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

// Normal CDF (Abramowitz & Stegun)
function normCdf(x) {
  const s = x < 0 ? -1 : 1, z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + s * erf);
}
function normInv(p) {
  // Beasley-Springer-Moro rough inverse via binary search (exact to 1e-6)
  let lo = -8, hi = 8;
  for (let i = 0; i < 40; i++) { const m = 0.5 * (lo + hi); if (normCdf(m) < p) lo = m; else hi = m; }
  return 0.5 * (lo + hi);
}
function dsrProb(srAnn, T, sk, ku, N = 60) {
  const srD = srAnn / Math.sqrt(365);
  const euler = 0.5772156649;
  const srStarD = Math.sqrt(1 / T) * ((1 - euler) * normInv(1 - 1 / N) + euler * normInv(1 - 1 / (N * Math.E)));
  const denom = Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD));
  return normCdf(((srD - srStarD) * Math.sqrt(T - 1)) / denom) * 100;
}

const ev18raw = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_events_18m.json'), 'utf8')).events;
const ev18 = ev18raw.filter((e) => (e.code === 'FLIP_SHORT' && e.fundRate < 0) || (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0));
const v5Raw = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_v5_18m_daily.json'), 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const allDays = [...v5ByDay.keys()].sort();
const N_DAYS = allDays.length, T0 = Date.parse(allDays[0] + 'T00:00:00Z'), T1 = Date.parse(allDays.at(-1) + 'T23:45:00Z');

function sim18(ev, slAtr, slCap, gap = 0, fee = 0.12, slip = 0.20) {
  const e = ev.nextOpen, isS = ev.dir === 'SHORT', d = Math.min(e * slCap, Math.max(e * 0.02, (ev.atr || e * 0.015) * slAtr));
  const sl = isS ? e + d : e - d, tp = !isS ? e * 2.0 : 0;
  let xp = e, cf = 0, ei = 0; const lim = Math.min(192, ev.fwd.length); const path = [];
  for (let f = 0; f < lim; f++) {
    const [o, h, l, c, bf] = ev.fwd[f]; cf += bf;
    if (isS ? h >= sl : l <= sl) {
      xp = isS ? Math.max(sl, o) * (1 + (slip + gap) / 100) : Math.min(sl, o) * (1 - (slip + gap) / 100);
      ei = f; const rn = (isS ? (e - xp) / e : (xp - e) / e) * 100 + (isS ? cf * 100 : -cf * 100) - fee; path.push({ c: rn, w: rn }); return { r: rn, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
    }
    if (tp > 0 && h >= tp) { ei = f; const rn = 100 - cf * 100 - Math.max(0.04, fee - 0.03); path.push({ c: rn, w: rn }); return { r: rn, exitTs: ev.ts + (ei + 1) * BAR_MS, path }; }
    const gC = (isS ? (e - c) / e : (c - e) / e) * 100, gW = (isS ? (e - h) / e : (l - e) / e) * 100, fA = isS ? cf * 100 : -cf * 100;
    path.push({ c: gC + fA - fee * 0.5, w: gW + fA - fee * 0.5 });
    if (f === lim - 1) { xp = c; ei = f; }
  }
  return { r: (isS ? (e - xp) / e : (xp - e) / e) * 100 + (isS ? cf * 100 : -cf * 100) - fee, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
}

function run18(cfg) {
  let eq = 1000, pk = 1000, brk = false, open = [], act = new Set(), cd = new Map(), trs = [], capDay = new Map();
  let stubs = 0;
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; if (cfg.brkHigh > 0) { if (d >= cfg.brkHigh) brk = true; else if (d <= cfg.brkLow) brk = false; } cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1); } };
  for (const ev of ev18) {
    fl(ev.ts);
    const isC = ev.code === 'CAPITULATION_FLIP';
    if (isC && cfg.skipBr > 0 && ev.breadth >= cfg.skipBr) continue;
    const dk = new Date(ev.ts).toISOString().slice(0, 10);
    if (isC && cfg.maxCapDay > 0 && (capDay.get(dk) || 0) >= cfg.maxCapDay) continue;
    if (act.has(ev.sym) || (cd.get(ev.sym) || 0) > ev.ts || open.length >= cfg.maxOpen) continue;
    let mult = 1.0;
    if (cfg.phys) mult = isC ? (ev.breadth < 30 ? 1.5 : (ev.breadth >= 55 ? 0.5 : 1.0)) : ((ev.atr || 0) / Math.max(1e-9, ev.nextOpen) * 100 >= 3.5 ? 1.5 : ((ev.atr || 0) / Math.max(1e-9, ev.nextOpen) * 100 < 2.0 ? 0.5 : 1.0));
    if (isC && cfg.capWt) mult *= cfg.capWt;
    if (cfg.brkHigh > 0 && brk) mult *= 0.5;
    const u = open.reduce((s, o) => s + o.m, 0), rawM = eq * cfg.pctEq * mult, av = Math.max(0, eq - u);
    const m = cfg.phys ? Math.min(av, rawM) : (av >= rawM ? rawM : 0);
    if (m < 10) continue;
    if (m < rawM * 0.5) stubs++;
    if (isC) capDay.set(dk, (capDay.get(dk) || 0) + 1);
    const gap = cfg.gap || 0;
    const o = sim18(ev, cfg.slA, cfg.slC, gap, gap > 0 ? 0.5 : 0.12, gap > 0 ? 0.5 : 0.20);
    const tr = { sym: ev.sym, ts: ev.ts, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)), r: o.r, path: o.path };
    act.add(ev.sym); open.push(tr); trs.push(tr);
  }
  fl(1e15);
  const nB = Math.ceil((T1 - T0) / BAR_MS) + 2, rd = new Float64Array(nB + 2), mw = new Float64Array(nB), mc = new Float64Array(nB);
  for (const t of trs) { const s = Math.max(0, Math.floor((t.ts - T0) / BAR_MS)), en = Math.min(nB - 1, s + t.path.length - 1); for (let k = 0; k < t.path.length - 1; k++) { const b = s + k; if (b >= nB) break; mc[b] += Math.max(-t.m, t.m * (t.path[k].c / 100)); mw[b] += Math.max(-t.m, t.m * (t.path[k].w / 100)); } rd[Math.min(nB, en)] += t.pnl; }
  let rr = 1000, pkW = 1000, ddW = 0, pe = 1000, ld = -1; const dRet = new Array(N_DAYS).fill(0);
  for (let b = 0; b < nB; b++) { rr += rd[b]; const ew = rr + mw[b], ec = rr + mc[b]; if (ew > pkW) pkW = ew; ddW = Math.max(ddW, (pkW - ew) / pkW * 100); const di = Math.floor((b * BAR_MS) / DAY_MS); if (di >= 0 && di < N_DAYS && di !== ld && b % 96 === 95) { dRet[di] = pe > 0 ? (ec - pe) / pe : 0; pe = ec; ld = di; } }
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const sk = skew(dRet), ku = kurt(dRet);
  return { eq, ddW, sr, dsr60: dsrProb(sr, N_DAYS, sk, ku, 60), sk, ku, dRet, stubs, n: trs.length, worst: trs.sort((a, b) => a.r - b.r).slice(0, 5) };
}

// ---------- BOMB A: SPRT NULL MONTE CARLO UNDER FAT TAILS ----------
const pro10 = run18({ maxOpen: 10, pctEq: 0.10, slA: 6, slC: 0.35 });
const safe7 = run18({ maxOpen: 10, pctEq: 0.10, slA: 8, slC: 0.50, skipBr: 55, maxCapDay: 3, brkHigh: 15, brkLow: 7.5 });
const safeC5 = run18({ maxOpen: 10, pctEq: 0.10, slA: 8, slC: 0.50, skipBr: 55, capWt: 0.5, brkHigh: 15, brkLow: 7.5 });
const phys10 = run18({ maxOpen: 10, pctEq: 0.10, slA: 6, slC: 0.35, phys: true });
const pro20 = run18({ maxOpen: 20, pctEq: 0.05, slA: 6, slC: 0.35 });

console.log('=== BOMB A: EMPIRICAL TYPE-I FALSE-PROMOTE (`H0: E[r]=0`, 5,000 FAT-TAIL PATHS, 365d) ===');
console.log(`  PRO_10S real daily: skew=${pro10.sk.toFixed(2)}, kurt=${pro10.ku.toFixed(1)}, DSR(N=60)=${pro10.dsr60.toFixed(1)}%, stubs=${phys10.stubs} on PHYS_10S`);
console.log(`  SAFE_7Y real daily: skew=${safe7.sk.toFixed(2)}, kurt=${safe7.ku.toFixed(1)}, DSR(N=60)=${safe7.dsr60.toFixed(1)}%`);

// PRNG xorshift32
let seed = 133742;
const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) / 4294967296); };

// Sequential test candidates (H0: mu <= 0, anytime stopping over t=20..365!)
function testGaussianBuggy(rets) {
  let eq = 1000; const pts = [{ d: '0', eq }];
  for (let i = 0; i < rets.length; i++) {
    eq *= (1 + rets[i]); pts.push({ d: String(i + 1), eq });
    if (i + 1 >= 20) { const s = computeWaldSprt(pts); if (s.status === 'PROMOTE') return 'PROMOTE'; if (s.status === 'KILL') return 'KILL'; }
  }
  return 'CONT';
}
// Candidate 1: Empirical Betting E-Process (Waudby-Smith & Ramdas / predictable half-Kelly clamped to [-c, c])
// Bounded wealth martingale: X_t = clamp(r_t / c, -1, 1) -> M_t = prod(1 + lam_t * X_t), H0: E[X_t] <= 0!
// By Ville's Inequality, P(exists t: M_t >= 1/alpha) <= alpha EXACTLY for ANY distribution/skew/fat-tail!
function testBettingEProcess(rets, c = 0.05, alpha = 0.05) {
  const thresh = 1 / alpha; // 20.0 -> log(20) = 2.996!
  let logE = 0, sumX = 0, sumX2 = 0;
  for (let t = 0; t < rets.length; t++) {
    const x = Math.max(-1, Math.min(1, rets[t] / c));
    if (t >= 20) {
      const mHat = sumX / t;
      const vHat = Math.max(0.02, sumX2 / t - mHat * mHat);
      // Predictable GRAPA-like plugin bet constrained strictly to [0, 0.5] so M_t stays >= 0.5!
      const lam = Math.max(0, Math.min(0.5, Math.max(0, mHat) / vHat));
      logE += Math.log(Math.max(1e-9, 1 + lam * x));
      if (logE >= Math.log(thresh)) return 'PROMOTE';
    }
    sumX += x; sumX2 += x * x;
  }
  return 'CONT';
}
// Candidate 2: Predictable (lagged-sigma, winsorized ±4σ) one-sided e-value (Ramdas/Grünwald Gaussian mixture on bounded z)
function testLaggedWinsorSprt(rets, h1Sr = 2.5) {
  const k = h1Sr / Math.sqrt(365);
  let llr = 0, n = 0, s1 = 0, s2 = 0;
  for (let t = 0; t < rets.length; t++) {
    const r = rets[t];
    if (t >= 20) {
      const muP = s1 / t, vP = Math.max(1e-8, (s2 - (s1 * s1) / t) / (t - 1)), sdP = Math.sqrt(vP);
      const z = Math.max(-4, Math.min(4, r / sdP));
      llr += k * z - (k * k) / 2; n++;
      if (llr >= 2.89) return 'PROMOTE';
      if (llr <= -2.25) return 'KILL';
    }
    s1 += r; s2 += r * r;
  }
  return 'CONT';
}
// Candidate 3: Exact Fixed-Cap Predictable `t`-E-process (normalizes by c_t = sqrt(r^2 + v_prev) — self-normalized, NO variance blowup!)
function testSelfNormBet(rets, alpha = 0.05) {
  let logE = 0, sX = 0, sX2 = 0;
  // Predictable scale from past RMS, winsorize strictly in [-1, 1] using 4*pastRMS
  for (let t = 0; t < rets.length; t++) {
    const r = rets[t];
    if (t >= 20) {
      const scale = Math.max(0.01, 4 * Math.sqrt(sX2 / t));
      const x = Math.max(-1, Math.min(1, r / scale));
      const lam = 0.35; // fixed conservative one-sided bet against H0: E[x] <= 0!
      logE += Math.log(1 + lam * x);
      if (logE >= Math.log(1 / alpha)) return 'PROMOTE';
    }
    sX += r; sX2 += r * r;
  }
  return 'CONT';
}

const zeroPro = pro10.dRet.map((r) => r - mean(pro10.dRet));
const zeroSafe = safe7.dRet.map((r) => r - mean(safe7.dRet));
for (const [label, nullSrc, trueSrc] of [['PRO_10S (skew +3.4)', zeroPro, pro10.dRet], ['SAFE_7Y', zeroSafe, safe7.dRet]]) {
  const N = 2500;
  const counts = { gBug: 0, gBugP: 0, bet: 0, betP: 0, lw: 0, lwP: 0, sn: 0, snP: 0 };
  for (let i = 0; i < N; i++) {
    const nullPath = Array.from({ length: 365 }, () => nullSrc[Math.floor(rand() * nullSrc.length)]);
    const truePath = Array.from({ length: 365 }, () => trueSrc[Math.floor(rand() * trueSrc.length)]);
    if (testGaussianBuggy(nullPath) === 'PROMOTE') counts.gBug++;
    if (testGaussianBuggy(truePath) === 'PROMOTE') counts.gBugP++;
    if (testBettingEProcess(nullPath) === 'PROMOTE') counts.bet++;
    if (testBettingEProcess(truePath) === 'PROMOTE') counts.betP++;
    if (testLaggedWinsorSprt(nullPath) === 'PROMOTE') counts.lw++;
    if (testLaggedWinsorSprt(truePath) === 'PROMOTE') counts.lwP++;
    if (testSelfNormBet(nullPath) === 'PROMOTE') counts.sn++;
    if (testSelfNormBet(truePath) === 'PROMOTE') counts.snP++;
  }
  console.log(`\n  [${label}] (target false-promote alpha <= 5.0%)`);
  console.log(`    LIVE Gaussian Wald SPRT (buggy): falsePromote=${(counts.gBug/N*100).toFixed(2)}% | power=${(counts.gBugP/N*100).toFixed(1)}%`);
  console.log(`    Lagged-sigma Winsor ±4σ SPRT   : falsePromote=${(counts.lw/N*100).toFixed(2)}% | power=${(counts.lwP/N*100).toFixed(1)}%`);
  console.log(`    WSR Betting E-Process (c=5%)   : falsePromote=${(counts.bet/N*100).toFixed(2)}% | power=${(counts.betP/N*100).toFixed(1)}%`);
  console.log(`    Self-Norm Fixed Bet (lam=0.35) : falsePromote=${(counts.sn/N*100).toFixed(2)}% | power=${(counts.snP/N*100).toFixed(1)}%`);
}

// ---------- BOMB B: NUCLEAR `GAP=0 / +10% / +20%` ACROSS `2021-2024`, `UNSEEN 223`, AND `18M` ----------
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
      const mk = (slA, slC, gap = 0) => {
        const d = Math.min(ePx * slC, Math.max(ePx * 0.02, atr1h * (slA / 2))), sl = isS ? ePx + d : ePx - d, tp = !isS ? ePx * 2 : 0;
        let xp = ePx, cf = 0, ei = 48, isTp = false;
        for (let f = 1; f <= 48; f++) {
          const br = kl[k + f];
          if (isS ? +br[2] >= sl : +br[3] <= sl) { xp = (isS ? Math.max(sl, +br[1]) * (1 + (gap > 0 ? 0.5 + gap : 0.2) / 100) : Math.min(sl, +br[1]) * (1 - (gap > 0 ? 0.5 + gap : 0.2) / 100)); ei = f; break; }
          if (tp > 0 && +br[2] >= tp) { xp = tp; isTp = true; ei = f; break; }
          if (f === 48) xp = +br[4];
        }
        const exTs = +kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
        const g = (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100;
        return { r: g + (isS ? cf * 100 : -cf * 100) - (isTp ? (gap > 0 ? 0.45 : 0.09) : (gap > 0 ? 0.50 : 0.12)), exitTs: exTs };
      };
      evs.push({ sym, ts, code, atrPct: (atr1h / ePx) * 50, br: (tCnt.get(ts) || 0) ? ((gCnt.get(ts) || 0) / tCnt.get(ts)) * 100 : 50, s6: mk(6, 0.35, 0), s6g10: mk(6, 0.35, 10), s6g20: mk(6, 0.35, 20), s8: mk(8, 0.50, 0), s8g10: mk(8, 0.50, 10), s8g20: mk(8, 0.50, 20) });
    }
  }
  evs.sort((a, b) => a.ts - b.ts);
  return evs;
}

function run1h(evs, cfg) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), capDay = new Map(), worst = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (cfg.brkHigh > 0) { if (d >= cfg.brkHigh) brk = true; else if (d <= cfg.brkLow) brk = false; } cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1); } };
  for (const e of evs) {
    fl(e.ts);
    const isC = e.code === 'CAPITULATION_FLIP';
    if (isC && cfg.skipBr > 0 && e.br >= cfg.skipBr) continue;
    const dk = new Date(e.ts).toISOString().slice(0, 10);
    if (isC && cfg.maxCapDay > 0 && (capDay.get(dk) || 0) >= cfg.maxCapDay) continue;
    if (act.has(e.sym) || (cd.get(e.sym) || 0) > e.ts || open.length >= cfg.maxOpen) continue;
    let mult = 1.0;
    if (cfg.phys) mult = isC ? (e.br < 30 ? 1.5 : (e.br >= 55 ? 0.5 : 1.0)) : (e.atrPct >= 3.5 ? 1.5 : (e.atrPct < 2.0 ? 0.5 : 1.0));
    if (isC && cfg.capWt) mult *= cfg.capWt;
    if (cfg.brkHigh > 0 && brk) mult *= 0.5;
    const u = open.reduce((s, o) => s + o.m, 0), rawM = eq * cfg.pctEq * mult, av = Math.max(0, eq - u);
    const m = cfg.phys ? Math.min(av, rawM) : (av >= rawM ? rawM : 0);
    if (m < 10) continue;
    if (isC) capDay.set(dk, (capDay.get(dk) || 0) + 1);
    const o = e[cfg.k];
    const pnl = Math.max(-m, m * (o.r / 100));
    worst.push({ sym: e.sym, code: e.code, dt: new Date(e.ts).toISOString().slice(0, 10), r: o.r });
    act.add(e.sym); open.push({ sym: e.sym, exitTs: o.exitTs, m, pnl });
  }
  fl(1e15);
  return { eq, dd, worst: worst.sort((a, b) => a.r - b.r).slice(0, 5) };
}

const [ev21, evNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'))
]);

console.log('\n=== BOMB B: `GAP=0 / +10% / +20%` NUCLEAR STRESS (`<= 1.0x`) ===');
console.log(`${'Book'.padEnd(28)} | ${'21-24 G0 / G10 / G20'.padEnd(24)} | ${'New223 G0 / G10 / G20'.padEnd(24)} | 18M G0 / G10 / G20 (DSR60)`);
const BOOK_SPECS = [
  ['PRO 5%x20s (SL6/35)',        { maxOpen: 20, pctEq: 0.05, slA: 6, slC: 0.35, k0: 's6', k10: 's6g10', k20: 's6g20' }],
  ['PRO_10S (SL6/35)',           { maxOpen: 10, pctEq: 0.10, slA: 6, slC: 0.35, k0: 's6', k10: 's6g10', k20: 's6g20' }],
  ['PHYS_10S (SL6/35)',          { maxOpen: 10, pctEq: 0.10, slA: 6, slC: 0.35, phys: true, k0: 's6', k10: 's6g10', k20: 's6g20' }],
  ['SAFE_7Y (SL8,3C,Brk)',       { maxOpen: 10, pctEq: 0.10, slA: 8, slC: 0.50, skipBr: 55, maxCapDay: 3, brkHigh: 15, brkLow: 7.5, k0: 's8', k10: 's8g10', k20: 's8g20' }],
  ['SAFE_CAP5 (SL8,CAP.5,Brk)',  { maxOpen: 10, pctEq: 0.10, slA: 8, slC: 0.50, skipBr: 55, capWt: 0.5, brkHigh: 15, brkLow: 7.5, k0: 's8', k10: 's8g10', k20: 's8g20' }],
  ['SAFE20S (5%x20s,br<55,Brk)', { maxOpen: 20, pctEq: 0.05, slA: 8, slC: 0.50, skipBr: 55, brkHigh: 15, brkLow: 7.5, k0: 's8', k10: 's8g10', k20: 's8g20' }],
  ['SAFE20S_C5 (5%x20s,CAP.5)',  { maxOpen: 20, pctEq: 0.05, slA: 8, slC: 0.50, skipBr: 55, capWt: 0.5, brkHigh: 15, brkLow: 7.5, k0: 's8', k10: 's8g10', k20: 's8g20' }],
  ['SAFE_SL6 (SL6,3C,Brk)',      { maxOpen: 10, pctEq: 0.10, slA: 6, slC: 0.35, skipBr: 55, maxCapDay: 3, brkHigh: 15, brkLow: 7.5, k0: 's6', k10: 's6g10', k20: 's6g20' }]
];
for (const [nm, c] of BOOK_SPECS) {
  const a0 = run1h(ev21, { ...c, k: c.k0 }), a10 = run1h(ev21, { ...c, k: c.k10 }), a20 = run1h(ev21, { ...c, k: c.k20 });
  const n0 = run1h(evNew, { ...c, k: c.k0 }), n10 = run1h(evNew, { ...c, k: c.k10 }), n20 = run1h(evNew, { ...c, k: c.k20 });
  const m0 = run18({ ...c, gap: 0 }), m10 = run18({ ...c, gap: 10 }), m20 = run18({ ...c, gap: 20 });
  console.log(`${nm.padEnd(28)} | $${a0.eq.toFixed(0).padStart(4)}/$${a10.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)} (DD${a0.dd.toFixed(0)}%) | $${n0.eq.toFixed(0).padStart(4)}/$${n10.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)} (DD${n0.dd.toFixed(0)}%) | $${m0.eq.toFixed(0).padStart(4)}/$${m10.eq.toFixed(0).padStart(4)}/$${m20.eq.toFixed(0).padStart(4)} (S${m0.sr.toFixed(2)}, D${m0.dsr60.toFixed(0)}%)`);
}
console.log('\n=== WORST-5 SINGLE TRADES (`2021-2024` `SAFE_7Y`, `GAP=0`) ===');
for (const w of run1h(ev21, { maxOpen: 10, pctEq: 0.10, skipBr: 55, maxCapDay: 3, brkHigh: 15, brkLow: 7.5, k: 's8' }).worst) {
  console.log(`  ${w.dt} ${w.sym.padEnd(14)} ${w.code.padEnd(18)} ${w.r.toFixed(1)}%`);
}
console.log('\n=== WORST-5 SINGLE TRADES (`18M` `SAFE_7Y`, `GAP=0`) ===');
for (const w of safe7.worst) {
  console.log(`  ${new Date(w.ts).toISOString().slice(0,10)} ${w.sym.padEnd(14)} ${w.r.toFixed(1)}%`);
}
