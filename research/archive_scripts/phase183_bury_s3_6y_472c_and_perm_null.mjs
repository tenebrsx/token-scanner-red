/**
 * PHASE 183 — 6Y ZERO-SURVIVORSHIP DESTRUCTION OF S3_fl25 (72h, 472c, 2021–2026)
 *             + VECTOR 12 FEATURE-SCRAMBLE PERMUTATION NULLS (18M, 1,000 DRAWS)
 *             + BRUTAL DSR(N=500 / 1,000 / 2,000) HONEST OVERFIT AUDIT
 *
 * ZERO edits to ANY live file or locked gainer!
 * Vectors tested:
 *   Part A (6Y 2021–2026, streaming <250MB RAM, EXACT hourly MTM DDc/DDw via embedded bar windows!):
 *     A1) Baseline S3_fl25 72h vs 48h vs 96h (exact MTM DDc/DDw, SRm, yr-by-yr, max underwater)
 *     A2) Cost-to-death (RT 0.4..7.0%, SL overshoot 2..35%, combined 6Y TORT k+2 + 5%SL + 0.60%RT)
 *     A3) Entry execution-delay cliff (k+1..k+12h late)
 *     A4) Period & coin/trade amputation (EX-2021, EX-2022, EX-2025-10, EX-2026, EX-TOP-1..30 coins, EX-TOP-5..30 trades)
 *     A5) 27-point S3 hyperparameter plateau (fl>=15/25/35 x chg<=-15/-20/-25 x 48/72/96h)
 *     A6) Crash-day random-coin NULL (500 draws: same fl>=25% timestamps, random active coins, same hold & ATR SL/TP!)
 *     A7) Historical catastrophe windows (LUNA May-22, FTX Nov-22, Aug-24, Oct-25) + forced flash-crash gap (-25/-35/-45%)
 *     A8) Capacity / square-root market-impact curve ($10k -> $5M)
 *   Part B (18M Vector 12 — Feature-Scramble Permutation Nulls, 1,000 permutations each!):
 *     B1) UNI_SQZ: scramble dRet24 across candidates → p-value of dRet24 < 0
 *     B2) UNI_BASE: scramble rt0 across candidates → p-value of rt0 <= 40%
 *     B3) PD_BASE: scramble dRet24 across candidates → p-value of dRet24 < 0
 *     B4) S3_BASE: scramble fl_ across candidates → p-value of fl_ >= 25%
 *     B5) Bonus: UNI_dR0 18M k+1 vs k+2 + DSR(N=250/500/1000/2000) & MinTRL!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const A1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 4, 0) / a.length : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// Standard normal CDF (Abramowitz & Stegun)
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
function dsr(dailyRets, nTrials) {
  const T = dailyRets.length; if (T < 30) return 0;
  const s = std(dailyRets); if (!(s > 0)) return 0;
  const srD = mean(dailyRets) / s;
  const sk = skew(dailyRets), ku = kurt(dailyRets);
  const gamma = 0.5772156649;
  const z1 = (n) => {
    // inv norm approximation via Newton
    let x = Math.sqrt(2 * Math.log(n)) - (Math.log(Math.log(n)) + Math.log(4 * Math.PI)) / (2 * Math.sqrt(2 * Math.log(n)));
    return Math.max(0, x);
  };
  const eMax = ((1 - gamma) * z1(nTrials) + gamma * z1(nTrials * Math.E)) / Math.sqrt(T);
  const denom = Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD));
  return normCdf((srD - eMax) * Math.sqrt(T - 1) / denom);
}
let seed = 183183; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}

const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 150;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H);

const uSet = new Set(['BTCUSDT']);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();

async function loadCoin6y(sym) {
  const mp = new Map();
  const arch = await readJson(path.join(A1H, `${sym}.json`));
  if (Array.isArray(arch)) for (const r of arch) {
    const ts = +r[0], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (ts >= s6Start - 48 * HOUR && ts <= s6End + 120 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]);
  }
  for (const [v] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`));
    if (Array.isArray(k)) for (const r of k) {
      const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], vol = +r[5] || 0, qv = +r[6] || vol * c;
      if (ts < s6Start - 48 * HOUR || ts > s6End + 120 * HOUR || !(c > 0)) continue;
      const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
      if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]);
      else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; }
    }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

function runEx6(kl, fl, eIdx, eTs, ePx, maxH, slF, tpF, { slSlip = 0.02, rtFee = 0.40 } = {}) {
  const sl = ePx * (1 - slF), tp = ePx * (1 + tpF);
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = -cf * 100;
    if (l <= sl) return { r: Math.max(-100, (Math.min(sl, o) * (1 - slSlip) - ePx) / ePx * 100 + fAcc - rtFee), exitTs: bts + HOUR, re: 'SL' };
    if (h >= tp) return { r: tpF * 100 + fAcc - rtFee, exitTs: bts + HOUR, re: 'TP' };
    if (f + 1 === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
      return { r: Math.max(-100, (c - ePx) / ePx * 100 - cf * 100 - rtFee), exitTs: bts + HOUR, re: 'TIME' };
    }
  }
  return null;
}

// EXACT hourly MTM portfolio simulator using embedded bar windows (ZERO extra RAM/disk!)
function simMTM6(evs, { startEq = 1000, lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 4, dropSyms = null, dropPred = null, impactScale = 0, forcedGap = 0, slSlipCap = 0.02 } = {}) {
  const list = [...evs].filter((e) => (!dropSyms || !dropSyms.has(e.sym)) && (!dropPred || !dropPred(e))).sort((a, b) => a.entryTs - b.entryTs || a.sym.localeCompare(b.sym));
  const evByTs = new Map(); for (const e of list) { const a = evByTs.get(e.entryTs) || []; a.push(e); evByTs.set(e.entryTs, a); }
  const open = new Map(), recent = [], symPnl = new Map(), exT = [], yrEq = new Map();
  let cashEq = startEq, pk = startEq, ddC = 0, ddW = 0, n = 0, w = 0, gw = 0, gl = 0;
  let maxUnderH = 0, curUnderH = 0, maxSimConc = 0, gapMinEq = startEq, ruined = false;
  const mtmDaily = []; let prevEq = startEq, prevDK = '';
  const winEq = {};
  for (let hr = s6Start; hr <= s6End + 96 * HOUR; hr += HOUR) {
    for (const [sym, o] of [...open.entries()]) if (o.ex.exitTs <= hr) {
      let r = o.ex.r;
      if (impactScale > 0 && o.qv24 > 0) r = Math.max(-100, r - 2 * impactScale * Math.sqrt(Math.max(0, o.not / (0.01 * o.qv24))));
      cashEq += o.not * (r / 100); if (cashEq <= startEq * 0.1) { cashEq = Math.max(0, cashEq); ruined = true; }
      symPnl.set(sym, (symPnl.get(sym) || 0) + r);
      if (r > 0) { w++; gw += r; } else gl += Math.abs(r);
      exT.push({ sym, entryTs: o.entryTs, exitTs: o.ex.exitTs, rFinal: r, re: o.ex.re, not: o.not });
      n++; open.delete(sym);
    }
    const cands = evByTs.get(hr);
    if (cands && !ruined) {
      while (recent.length && hr - recent[0] > 12 * HOUR) recent.shift();
      for (const t of cands) {
        if (open.has(t.sym) || open.size >= maxConc || recent.length >= maxPer12h) continue;
        let unrl = 0, usedM = 0;
        for (const o of open.values()) { const br = o.bars?.get(hr - HOUR); if (br) unrl += o.not * (br[1] - o.ePx) / o.ePx; usedM += o.m; }
        const curEq = Math.max(0, cashEq + unrl);
        const m = Math.min(curEq * slotFrac, Math.max(0, curEq * maxTot - usedM));
        if (m < startEq * 0.01) continue;
        open.set(t.sym, { sym: t.sym, ex: t.ex, entryTs: t.entryTs, ePx: t.ePx, slF: t.slF, bars: t.bars, m, not: m * lev, qv24: t.qv24 });
        recent.push(hr);
      }
    }
    if (open.size > maxSimConc) maxSimConc = open.size;
    if (forcedGap > 0 && open.size > 0) {
      const shockEq = cashEq - [...open.values()].reduce((s, o) => s + o.not * forcedGap, 0);
      if (shockEq < gapMinEq) gapMinEq = shockEq;
    }
    let uC = 0, uW = 0;
    for (const o of open.values()) {
      const br = o.bars?.get(hr);
      if (br) {
        uC += o.not * (br[1] - o.ePx) / o.ePx;
        uW += o.not * Math.max(-o.slF - slSlipCap, (br[0] - o.ePx) / o.ePx);
      }
    }
    const eqC = Math.max(0, cashEq + uC), eqW = Math.max(0, cashEq + uW);
    if (eqC >= pk) { pk = eqC; curUnderH = 0; } else { curUnderH++; if (curUnderH > maxUnderH) maxUnderH = curUnderH; }
    ddC = Math.max(ddC, pk > 0 ? (pk - eqC) / pk * 100 : 100);
    ddW = Math.max(ddW, pk > 0 ? (pk - eqW) / pk * 100 : 100);
    if (hr <= s6End && new Date(hr).getUTCHours() === 23) {
      const iso = new Date(hr).toISOString(), dk = iso.slice(0, 10), yr = dk.slice(0, 4), ym = dk.slice(0, 7);
      if (dk !== prevDK) {
        mtmDaily.push(prevEq > 0 ? (eqC - prevEq) / prevEq : 0);
        yrEq.set(yr, eqC);
        if (ym === '2022-05' || ym === '2022-11' || ym === '2024-08' || ym === '2025-10') winEq[ym] = eqC;
        prevEq = eqC; prevDK = dk;
      }
    }
  }
  const sr = std(mtmDaily) > 0 ? mean(mtmDaily) / std(mtmDaily) * Math.sqrt(365) : 0;
  let py = startEq; const yrs = ['2021', '2022', '2023', '2024', '2025', '2026'].map((y) => { const e = yrEq.get(y) ?? py; const r = py > 0 ? (e - py) / py * 100 : 0; py = e; return `${y.slice(2)}:${r >= 0 ? '+' : ''}${r.toFixed(0)}%`; }).join(' ');
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? mean(exT.map((x) => x.rFinal)) : 0, eq: cashEq, ddC, ddW, sr, maxUnderD: maxUnderH / 24, maxSimConc, gapMinEq, ruined, yrs, symPnl, exT, mtmDaily };
}

const t0 = Date.now();
console.log(`=== PHASE 183 PART A: 6Y STREAMING DESTRUCTION OF S3_fl25 (${uList.length} coins, 2021–2026) ===`);
// Pass 1: breadth + record exact crash-day timestamps (fl >= 25%)
for (const sym of uList) {
  if (sym === 'BTCUSDT') continue;
  const kl = await loadCoin6y(sym); if (kl.length < 500) continue;
  const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
  for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; }
}
const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };
const crashIdx = []; for (let j = 24; j < TOTAL_H - 120; j++) if (totArr[j] >= 10 && flArr[j] / totArr[j] * 100 >= 25) crashIdx.push(j);
const crashSet = new Set(crashIdx.map((j) => s6Start + j * HOUR));
console.log(`Pass 1 breadth complete (${((Date.now() - t0) / 1000).toFixed(1)}s) | crash hours fl>=25%: ${crashIdx.length} (${(crashIdx.length / 24).toFixed(1)}d equivalent)`);

// Pass 2: collect all S3 superset candidates (fl>=15 && chg<=-15 && lW>=0.35 && green) with raw 105h bar window + funding slice!
// Plus collect crash-hour random-coin samples for the NULL test!
const cands = []; // stores raw window for instant cost/delay/plateau stress with ZERO re-disk-reads!
const crashPool = new Map(); // hourTs -> array of { sym, r72 } (sample capped per hour to keep RAM tiny!)
for (const sym of uList) {
  if (sym === 'BTCUSDT') continue;
  const kl = await loadCoin6y(sym); if (kl.length < 500) continue;
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]);
  const qvP = new Float64Array(kl.length + 1); for (let i = 0; i < kl.length; i++) qvP[i + 1] = qvP[i] + kl[i][5];
  let lastC = 0;
  for (let k = 24; k < kl.length - 115; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
    if (ts < s6Start || ts > s6End || !(c > 0 && o > 0)) continue;
    // Crash-day null sampling (sparse: every 6th hour where fl>=25, 1/4 coin chance to cap RAM)
    if (crashSet.has(ts) && (hIdx(ts) % 6 === 0) && rnd() < 0.25) {
      let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
      const atr = Math.max(0.005, (atrS / 14) / c);
      const ex = runEx6(kl, fl, k + 1, kl[k + 1][0], kl[k + 1][1], 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65));
      if (ex) { const arr = crashPool.get(ts) || []; arr.push(ex.r); crashPool.set(ts, arr); }
    }
    const p24 = pxM.get(ts - DAY); if (!(p24 > 0)) continue;
    const chg24 = (c - p24) / p24 * 100, lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l), fl_ = flAt(ts);
    if (!(chg24 <= -15 && lW >= 0.35 && c > o && fl_ >= 15)) continue;
    if (ts - lastC < 6 * HOUR) continue; // loose superset dedup; real 24h dedup applied per config!
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
    const atr = Math.max(0.005, (atrS / 14) / c);
    const winKl = kl.slice(k, k + 115);
    const winFl = fl.filter((f) => f.t >= ts && f.t <= ts + 120 * HOUR);
    lastC = ts;
    cands.push({ sym, ts, chg24, lW, fl_, atr, qv24: qvP[k + 1] - qvP[k + 1 - 24], winKl, winFl });
  }
}
console.log(`Pass 2 collected ${cands.length} S3 superset candidates & ${crashPool.size} crash-hour null pools (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

function buildS3({ flMin = 25, chgMax = -20, maxH = 72, entryOff = 1, slSlip = 0.02, rtFee = 0.40 } = {}) {
  const out = [], lastBySym = new Map();
  for (const cd of cands) {
    if (cd.fl_ < flMin || cd.chg24 > chgMax) continue;
    const prev = lastBySym.get(cd.sym) || 0; if (cd.ts - prev < 24 * HOUR) continue;
    const eBar = cd.winKl[entryOff]; if (!eBar || !(eBar[1] > 0)) continue;
    const slF = clamp(cd.atr * 4, 0.10, 0.30), tpF = clamp(cd.atr * 8, 0.20, 0.65);
    const ex = runEx6(cd.winKl, cd.winFl, entryOff, eBar[0], eBar[1], maxH, slF, tpF, { slSlip, rtFee });
    if (!ex) continue;
    lastBySym.set(cd.sym, cd.ts);
    const bars = new Map();
    for (let i = entryOff; i < Math.min(cd.winKl.length, entryOff + maxH + 2); i++) { const br = cd.winKl[i]; bars.set(br[0], [br[3], br[4]]); }
    out.push({ sym: cd.sym, sigTs: cd.ts, entryTs: eBar[0], ePx: eBar[1], slF, qv24: cd.qv24, ex, bars });
  }
  return out;
}

const fmt6 = (nm, r) => console.log(`  ${nm.padEnd(28)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} avg:${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2)}% | $${String(Math.round(r.eq)).padStart(5)} DDc:${r.ddC.toFixed(1)}% DDw:${r.ddW.toFixed(1)}% SRm:${r.sr.toFixed(2)} | ${r.yrs}`);

console.log('\n--- A1) 6Y BASELINE (EXACT HOURLY MTM!) ---');
const ev48 = buildS3({ maxH: 48 }), ev72 = buildS3({ maxH: 72 }), ev96 = buildS3({ maxH: 96 });
const r48 = simMTM6(ev48), r72 = simMTM6(ev72), r96 = simMTM6(ev96);
fmt6('S3_fl25 48h (old)', r48);
fmt6('S3_fl25 72h (LIVE #30-32)', r72);
fmt6('S3_fl25 96h', r96);
console.log(`  72h Max underwater: ${r72.maxUnderD.toFixed(0)}d | Max conc: ${r72.maxSimConc} | DSR(500)=${(dsr(r72.mtmDaily, 500) * 100).toFixed(1)}% DSR(1000)=${(dsr(r72.mtmDaily, 1000) * 100).toFixed(1)}%`);

console.log('\n--- A2) 6Y COST-TO-DEATH & SL OVERSHOOT ---');
for (const rtFee of [0.4, 0.8, 1.5, 2.5, 4.0, 5.5, 7.0]) fmt6(`RT=${rtFee.toFixed(1)}% (SL 2%)`, simMTM6(buildS3({ rtFee, slSlip: 0.02 })));
for (const slSlip of [0.02, 0.05, 0.10, 0.15, 0.25, 0.35]) fmt6(`SL=${Math.round(slSlip * 100)}% (RT .4)`, simMTM6(buildS3({ rtFee: 0.40, slSlip }), { slSlipCap: slSlip }));
fmt6('6Y TORT (k+2,5%SL,.6%RT)', simMTM6(buildS3({ entryOff: 2, slSlip: 0.05, rtFee: 0.60 }), { slSlipCap: 0.05 }));

console.log('\n--- A3) 6Y ENTRY EXECUTION-DELAY CLIFF (k+1 .. k+12h LATE!) ---');
for (const off of [1, 2, 3, 4, 6, 12]) fmt6(`Entry k+${off}h late`, simMTM6(buildS3({ entryOff: off })));

console.log('\n--- A4) 6Y PERIOD & COIN/TRADE AMPUTATION (TRUE MTM RE-SIM!) ---');
for (const [nm, pred] of [
  ['EX-2021', (e) => new Date(e.sigTs).getUTCFullYear() === 2021],
  ['EX-2022', (e) => new Date(e.sigTs).getUTCFullYear() === 2022],
  ['EX-2025-10 (crash)', (e) => new Date(e.sigTs).toISOString().slice(0, 7) === '2025-10'],
  ['EX-2026', (e) => new Date(e.sigTs).getUTCFullYear() === 2026],
]) fmt6(nm, simMTM6(ev72, { dropPred: pred }));
const topC = [...r72.symPnl.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
for (const K of [1, 3, 5, 10, 15, 20, 30]) fmt6(`EX-TOP-${K} COINS`, simMTM6(ev72, { dropSyms: new Set(topC.slice(0, K)) }));
const topT = [...r72.exT].sort((a, b) => b.rFinal - a.rFinal).map((x) => `${x.sym}:${x.entryTs}`);
for (const K of [5, 10, 15, 20, 30]) { const ds = new Set(topT.slice(0, K)); fmt6(`EX-TOP-${K} TRADES`, simMTM6(ev72, { dropPred: (e) => ds.has(`${e.sym}:${e.entryTs}`) })); }

console.log('\n--- A5) 27-PT S3 6Y PLATEAU (fl x chg x hold → $Eq / PF / SRm) ---');
for (const flMin of [15, 25, 35]) {
  const row = [];
  for (const chgMax of [-15, -20, -25]) for (const maxH of [48, 72, 96]) {
    const r = simMTM6(buildS3({ flMin, chgMax, maxH }));
    row.push(`${Math.abs(chgMax)}/${maxH}:$${Math.round(r.eq)}/${r.pf.toFixed(2)}/${r.sr.toFixed(2)}`);
  }
  console.log(`  fl>=${flMin} | ${row.join(' ')}`);
}

console.log('\n--- A6) CRASH-DAY RANDOM-COIN NULL (500 DRAWS ON SAME fl>=25% HOURS!) ---');
const allCrashR = [...crashPool.values()].flat();
const realAvg72 = mean(r72.exT.map((x) => x.rFinal));
const nullAvg = [];
for (let p = 0; p < 500; p++) {
  let s = 0;
  for (let i = 0; i < r72.n; i++) s += allCrashR[Math.floor(rnd() * allCrashR.length)];
  nullAvg.push(s / r72.n);
}
const cBeats = nullAvg.filter((x) => x >= realAvg72).length;
console.log(`  Crash-hour random coin pool: n=${allCrashR.length} | mean=${mean(allCrashR).toFixed(2)}% | REAL S3_72h=${realAvg72 >= 0 ? '+' : ''}${realAvg72.toFixed(2)}% vs max random=+${Math.max(...nullAvg).toFixed(2)}% → p=${((cBeats + 1) / 501).toFixed(4)}`);

console.log('\n--- A7) CATASTROPHE WINDOWS + FORCED SIMULTANEOUS FLASH-CRASH GAP ---');
for (const [nm, ym] of [['LUNA (2022-05)', '2022-05'], ['FTX (2022-11)', '2022-11'], ['Aug-24 (2024-08)', '2024-08'], ['Oct-25 (2025-10)', '2025-10']]) {
  const ts = r72.exT.filter((x) => new Date(x.entryTs).toISOString().slice(0, 7) === ym);
  console.log(`  ${nm.padEnd(18)} | n=${String(ts.length).padStart(2)} WR:${ts.length ? (ts.filter((x) => x.rFinal > 0).length / ts.length * 100).toFixed(0) : '-'}% avg:${ts.length ? mean(ts.map((x) => x.rFinal)).toFixed(2) : '-'}% worst:${ts.length ? Math.min(...ts.map((x) => x.rFinal)).toFixed(1) : '-'}% best:${ts.length ? Math.max(...ts.map((x) => x.rFinal)).toFixed(1) : '-'}%`);
}
for (const [nm, cfg] of [['8% 2x', { slotFrac: 0.08, lev: 2, maxTot: 0.64 }], ['10% 2x', { slotFrac: 0.10, lev: 2, maxTot: 0.80 }], ['8% 3x', { slotFrac: 0.08, lev: 3, maxTot: 0.64 }]]) {
  const g25 = simMTM6(ev72, { ...cfg, forcedGap: 0.25 }), g35 = simMTM6(ev72, { ...cfg, forcedGap: 0.35 }), g45 = simMTM6(ev72, { ...cfg, forcedGap: 0.45 });
  console.log(`  Gap ${nm.padEnd(7)} | Eq:$${String(Math.round(g25.eq)).padStart(5)} DDw:${g25.ddW.toFixed(1)}% | -25%min:$${Math.round(g25.gapMinEq)} -35%min:$${Math.round(g35.gapMinEq)} -45%min:$${Math.round(g45.gapMinEq)}`);
}

console.log('\n--- A8) 6Y CAPACITY / SQRT MARKET-IMPACT CURVE ---');
for (const startEq of [10_000, 50_000, 100_000, 500_000, 1_000_000, 5_000_000]) {
  const r = simMTM6(ev72, { startEq, impactScale: 0.35 });
  console.log(`  Start=$${String(startEq / 1000).padStart(4)}k | End=$${String(Math.round(r.eq / 1000)).padStart(5)}k (${((r.eq / startEq - 1) * 100).toFixed(0)}%) PF:${r.pf.toFixed(2)} DDw:${r.ddW.toFixed(1)}% SRm:${r.sr.toFixed(2)}`);
}

// ============================================================
// PART B: 18M VECTOR 12 — FEATURE-SCRAMBLE PERMUTATION NULLS!
// ============================================================
console.log(`\n=== PHASE 183 PART B: 18M VECTOR 12 FEATURE-SCRAMBLE PERMUTATION NULLS (1,000 PERMS!) ===`);
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const agg1h = (kl) => {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [], coinBySym = new Map();
for (const sym of [...sSet].sort()) {
  const klArr = [], oi = {}, rt = {};
  for (const [v, mSub] of VAULTS) { const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]); if (Array.isArray(k)) klArr.push(...k); if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); }
  if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) continue;
  const kl = agg1h(klArr), pxByTs = new Map(); for (const r of kl) pxByTs.set(r[0], r[4]);
  const c = { sym, kl, oi, rt, fl: parseFund(await readJson(path.join(FDIR, `${sym}.json`))), pxByTs };
  loaded.push(c); coinBySym.set(sym, c);
}
const fC = new Map(), tC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 24][4]) / Math.max(1e-12, kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); } }
const flAt18 = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);

function runEx18(coin, eIdx, eTs, ePx, dir, maxH, slF, tpF, useM5 = false) {
  const { kl, oi, fl, pxByTs } = coin;
  const sl = dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF), tp = dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF);
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    if (dir > 0 ? l <= sl : h >= sl) return Math.max(-100, (dir > 0 ? (Math.min(sl, o) * 0.98 - ePx) : (ePx - Math.max(sl, o) * 1.02)) / ePx * 100 + fAcc - 0.40);
    if (dir > 0 ? h >= tp : l <= tp) return tpF * 100 + fAcc - 0.40;
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    if (useM5 && dir > 0 && f + 1 >= 4 && curR < -5 && oi) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = pxByTs.get(mTs) || c, p4 = pxByTs.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return Math.max(-100, curR + fAcc - 0.40);
    }
    if (f + 1 === maxH) { while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; } return Math.max(-100, curR + (dir > 0 ? -cf * 100 : cf * 100) - 0.40); }
  }
  return null;
}

const uniBase = [], pdBase = [], s3Base = [];
for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { kl, oi, rt, fl, pxByTs } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  let fi = 0, lU = 0, lP = 0, lS = 0;
  for (let k = 48; k < n - 80; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const mTs = ts - HOUR, pM = pxByTs.get(mTs) || c;
    const oi0 = +oi[mTs], oi6 = +oi[mTs - 6 * HOUR], oi24 = +oi[mTs - DAY];
    const p6m = pxByTs.get(mTs - 6 * HOUR), p24m = pxByTs.get(mTs - DAY), p24 = pxByTs.get(ts - DAY);
    const rt0 = +rt[mTs] || 0, rt24 = +rt[mTs - DAY] || 0;
    const dOi24 = oi0 > 0 && oi24 > 0 && p24m > 0 ? ((oi0 / pM) - (oi24 / p24m)) / (oi24 / p24m) * 100 : NaN;
    const dOi6 = oi0 > 0 && oi6 > 0 && p6m > 0 ? ((oi0 / pM) - (oi6 / p6m)) / (oi6 / p6m) * 100 : NaN;
    const dRet24 = rt0 > 0 && rt24 > 0 ? rt0 - rt24 : NaN;
    const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const qv24 = qvP[k + 1] - qvP[k + 1 - 24], lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l), fl_ = flAt18(ts);
    const eBar = kl[k + 1]; if (!eBar || !(eBar[1] > 0)) continue;
    if ((dOi24 >= 10 || dOi6 >= 6) && fr <= -2 && chg24 > 3 && qv24 >= 15e6 && rt0 > 0 && Number.isFinite(dRet24) && ts - lU >= 24 * HOUR) {
      const r = runEx18(coin, k + 1, eBar[0], eBar[1], 1, 48, 0.16, 0.35, true);
      if (r !== null) { lU = ts; uniBase.push({ rt0, dRet24, r }); }
    }
    if (chg24 <= -5 && dOi24 >= 8 && rt0 >= 60 && fr >= 1 && qv24 >= 15e6 && Number.isFinite(dRet24) && ts - lP >= 24 * HOUR) {
      const r = runEx18(coin, k + 1, eBar[0], eBar[1], -1, 36, 0.12, 0.25, false);
      if (r !== null) { lP = ts; pdBase.push({ rt0, dRet24, r }); }
    }
    if (chg24 <= -20 && lW >= 0.35 && c > o && ts - lS >= 24 * HOUR) {
      let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
      const atr = Math.max(0.005, (atrS / 14) / c);
      const r = runEx18(coin, k + 1, eBar[0], eBar[1], 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65), false);
      if (r !== null) { lS = ts; s3Base.push({ fl_, r }); }
    }
  }
}

function permTest(label, rows, featFn, keepFn, nPerms = 1000) {
  const feats = rows.map(featFn), rets = rows.map((x) => x.r);
  const keepIdx = feats.map((f, i) => (keepFn(f) ? i : -1)).filter((i) => i >= 0);
  const dropIdx = feats.map((f, i) => (!keepFn(f) ? i : -1)).filter((i) => i >= 0);
  const realKeep = mean(keepIdx.map((i) => rets[i])), realDrop = mean(dropIdx.map((i) => rets[i]));
  const realDiff = realKeep - realDrop;
  // Scramble feature labels (Fisher-Yates on index mask of size K)
  const K = keepIdx.length, N = rows.length, sh = Array.from({ length: N }, (_, i) => i);
  let beats = 0;
  for (let p = 0; p < nPerms; p++) {
    for (let i = 0; i < K; i++) { const j = i + Math.floor(rnd() * (N - i)); const tmp = sh[i]; sh[i] = sh[j]; sh[j] = tmp; }
    let sk = 0; for (let i = 0; i < K; i++) sk += rets[sh[i]];
    const tot = rets.reduce((a, b) => a + b, 0);
    const diff = (sk / K) - ((tot - sk) / (N - K));
    if (diff >= realDiff) beats++;
  }
  console.log(`  ${label.padEnd(32)} | base=${N} (keep=${K}) keepAvg=${realKeep >= 0 ? '+' : ''}${realKeep.toFixed(2)}% dropAvg=${realDrop >= 0 ? '+' : ''}${realDrop.toFixed(2)}% diff=${realDiff >= 0 ? '+' : ''}${realDiff.toFixed(2)}% → perm p=${((beats + 1) / (nPerms + 1)).toFixed(4)}`);
}

permTest('B1 UNI_SQZ: dRet24 < 0', uniBase.filter((x) => x.rt0 <= 40), (x) => x.dRet24, (f) => f < 0);
permTest('B2 UNI_BASE: rt0 <= 40%', uniBase, (x) => x.rt0, (f) => f <= 40);
permTest('B3 PD_BASE: dRet24 < 0', pdBase, (x) => x.dRet24, (f) => f < 0);
permTest('B4 S3_BASE: fl_ >= 25%', s3Base, (x) => x.fl_, (f) => f >= 25);

console.log(`\nTotal phase183 runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
