/**
 * PHASE 180 — BUILD & TORTURE AUTOPSY-MOTIVATED STRUCTURAL UPGRADES
 *             (FROM PHASE 179: SL TIGHTENING, 72h/96h HOLD, SMART RUNNER, BTC<=-2% ON S3,
 *              5Y BLIND 3d/4d CHECK ON PD, EX-OCT25, EX-10C, TORTURE & 5K BOOTSTRAP!)
 *
 * ZERO edits to ANY live file or locked gainer!
 * Only structural upgrades that BEAT CORE25 on paired bootstrap + torture survive!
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
const QTRS = ['H2_25', 'H1_26', 'Q3_26', 'Q4_26'];
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const qtrOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : ts < Date.UTC(2026, 9, 1) ? 'Q3_26' : 'Q4_26');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? mean(a.map((x) => ((x - m) / s) ** 3)) : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? mean(a.map((x) => ((x - m) / s) ** 4)) : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const tStat = (a) => (a.length > 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0);
function normCdf(x) { const s = x < 0 ? -1 : 1; x = Math.abs(x) / Math.SQRT2; const t = 1 / (1 + 0.3275911 * x); return 0.5 * (1 + s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x))); }
function dsrCalc(drs, nT = 500) { const T = drs.length; if (T < 30 || std(drs) === 0) return 0; const srD = mean(drs) / std(drs), g3 = skew(drs), g4 = kurt(drs); const srStd = Math.sqrt(Math.max(1e-12, (1 - g3 * srD + ((g4 - 1) / 4) * srD * srD) / (T - 1))); const inv = (p) => { const t = Math.sqrt(Math.log(1 / (p * p))); return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t); }; return normCdf((srD - Math.sqrt(1 / T) * ((1 - 0.5772156649) * inv(1 / nT) + 0.5772156649 * inv(1 / (nT * Math.E)))) / srStd) * 100; }
let seed = 180180; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function bootPair(ra, rb) { let wE = 0, wS = 0; const N = Math.min(ra.length, rb.length), B = 14; for (let p = 0; p < 5000; p++) { let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0; for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { const a = ra[(i0 + j) % N], b = rb[(i0 + j) % N]; ea *= Math.max(0.01, 1 + a); eb *= Math.max(0.01, 1 + b); sa += a; s2a += a * a; sb += b; s2b += b * b; } } if (ea > eb) wE++; if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wS++; } return `P(Eq)=${(wE / 50).toFixed(1)}% P(SR)=${(wS / 50).toFixed(1)}%`; }
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function agg1h(kl) {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}

function runExit(coin, entryIdx, entryTs, ePxRaw, dir, maxH, slFrac, tpFrac, {
  useM5 = false, beAtPct = 0, runnerCheckH = 0, runnerMinR = 5, runnerMaxH = 96, chasePct = 0, slSlip = 0.02, rtFee = 0.40,
} = {}) {
  const { kl, oi, fl, pxByTs } = coin;
  const ePx = dir > 0 ? ePxRaw * (1 + chasePct / 100) : ePxRaw * (1 - chasePct / 100);
  let sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= entryTs) q++;
  let cf = 0, beArmed = false, effMaxH = maxH;
  for (let f = 0; f < Math.max(maxH, runnerMaxH); f++) {
    const br = kl[entryIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    const hr = f + 1;
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip));
      return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - rtFee), re: beArmed ? 'BE' : 'SL', exitTs: bts + HOUR, slFrac, dir, ePx, entryTs };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) return { r: tpFrac * 100 + fAcc - rtFee, re: 'TP', exitTs: bts + HOUR, slFrac, dir, ePx, entryTs };
    const hiR = (dir > 0 ? (h - ePx) : (ePx - l)) / ePx * 100;
    if (beAtPct > 0 && !beArmed && hiR >= beAtPct) { beArmed = true; sl = ePx; }
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    if (useM5 && dir > 0 && hr >= 4 && curR < -5 && oi) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = pxByTs.get(mTs) || c, p4 = pxByTs.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), re: 'M5', exitTs: bts + HOUR, slFrac, dir, ePx, entryTs };
    }
    if (runnerCheckH > 0 && hr === runnerCheckH && curR >= runnerMinR) effMaxH = runnerMaxH;
    if (hr === effMaxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > entryTs) cf += fl[q].r; q++; }
      const fEnd = dir > 0 ? -cf * 100 : cf * 100;
      return { r: Math.max(-100, curR + fEnd - rtFee), re: 'TIME', exitTs: bts + HOUR, slFrac, dir, ePx, entryTs };
    }
  }
  return null;
}

function simMTM(evs, coinBySym, { lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 4, dropSyms = null } = {}) {
  const list = [...evs].filter((e) => !dropSyms || !dropSyms.has(e.sym)).sort((a, b) => a.entryTs - b.entryTs || a.sym.localeCompare(b.sym));
  const evByTs = new Map(); for (const e of list) { const a = evByTs.get(e.entryTs) || []; a.push(e); evByTs.set(e.entryTs, a); }
  const open = new Map(), recent = [], symPnl = new Map(), exT = [];
  let cashEq = 1000, pk = 1000, ddC = 0, ddW = 0, n = 0, w = 0, gw = 0, gl = 0;
  const mtmDaily = []; let prevEq = 1000, prevDK = '';
  for (let hr = d0; hr <= d1 + DAY; hr += HOUR) {
    for (const [sym, o] of [...open.entries()]) if (o.ex.exitTs <= hr) {
      cashEq += o.not * (o.ex.r / 100); if (cashEq <= 100) cashEq = Math.max(0, cashEq);
      symPnl.set(sym, (symPnl.get(sym) || 0) + o.ex.r);
      if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r);
      exT.push(o); n++; open.delete(sym);
    }
    const cands = evByTs.get(hr);
    if (cands && cashEq > 100) {
      while (recent.length && hr - recent[0] > 12 * HOUR) recent.shift();
      for (const t of cands) {
        if (open.has(t.sym) || open.size >= maxConc || recent.length >= maxPer12h) continue;
        let unrl = 0, usedM = 0;
        for (const o of open.values()) { const br = coinBySym.get(o.sym).barByTs.get(hr - HOUR); if (br) unrl += o.not * (o.dir > 0 ? (br[4] - o.ePx) / o.ePx : (o.ePx - br[4]) / o.ePx); usedM += o.m; }
        const curEq = Math.max(0, cashEq + unrl);
        const m = Math.min(curEq * slotFrac, Math.max(0, curEq * maxTot - usedM));
        if (m < 10) continue;
        open.set(t.sym, { sym: t.sym, ex: t.ex, dir: t.ex.dir, ePx: t.ex.ePx, m, not: m * lev, qtr: t.qtr }); recent.push(hr);
      }
    }
    let uC = 0, uW = 0;
    for (const o of open.values()) { const br = coinBySym.get(o.sym).barByTs.get(hr); if (br) { uC += o.not * (o.dir > 0 ? (br[4] - o.ePx) / o.ePx : (o.ePx - br[4]) / o.ePx); const wPx = o.dir > 0 ? br[3] : br[2]; uW += o.not * Math.max(-o.ex.slFrac - 0.02, o.dir > 0 ? (wPx - o.ePx) / o.ePx : (o.ePx - wPx) / o.ePx); } }
    const eqC = Math.max(0, cashEq + uC), eqW = Math.max(0, cashEq + uW);
    if (eqC > pk) pk = eqC; ddC = Math.max(ddC, pk > 0 ? (pk - eqC) / pk * 100 : 100); ddW = Math.max(ddW, pk > 0 ? (pk - eqW) / pk * 100 : 100);
    const dk = new Date(hr).toISOString().slice(0, 10);
    if (hr <= d1 && new Date(hr).getUTCHours() === 23 && dk !== prevDK) { mtmDaily.push(prevEq > 0 ? (eqC - prevEq) / prevEq : 0); prevEq = eqC; prevDK = dk; }
  }
  const sr = std(mtmDaily) > 0 ? mean(mtmDaily) / std(mtmDaily) * Math.sqrt(365) : 0;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? mean(exT.map((x) => x.ex.r)) : 0, eq: cashEq, ddW, sr, mtmDaily, symPnl, exT };
}
function row(lbl, evs, coinBySym, base = null) {
  const r = simMTM(evs, coinBySym);
  const top10 = [...r.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]);
  const rd = simMTM(evs, coinBySym, { dropSyms: new Set(top10) });
  const rNoOct = simMTM(evs.filter((e) => !(e.sigTs >= Date.UTC(2025, 9, 1) && e.sigTs < Date.UTC(2025, 10, 1))), coinBySym);
  const bStr = base ? ` | ${bootPair(r.mtmDaily, base.mtmDaily)}` : '';
  console.log(`  ${lbl.padEnd(32)}| n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} avg:${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2)}% | $${String(Math.round(r.eq)).padStart(6)} DDw:${r.ddW.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR:${dsrCalc(r.mtmDaily).toFixed(0)}% | EX10C:$${Math.round(rd.eq)}/PF${rd.pf.toFixed(2)} EX-O:$${Math.round(rNoOct.eq)}${bStr}`);
  return r;
}
const dedup = (arr) => { const seen = new Set(), out = []; for (const e of [...arr].sort((a, b) => a.entryTs - b.entryTs)) { const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!seen.has(k)) { seen.add(k); out.push(e); } } return out; };

// PART 0: 5Y WEEKLY BLIND 2022–2024 CHECK FOR PD AT 1d / 2d / 3d / 4d / 5d (BEFORE TRUSTING 72h PD!)
console.log('=== PART 0: 5Y BLIND 2022–2024 PD SHORT HORIZON CURVE (1d..5d, 150c, ZERO OVERLAP!) ===');
const wDir = path.join(CACHE, 'frontier_data/metrics_5y_weekly'), pDir = path.join(CACHE, 'frontier_data/all697_perp_1d');
const pdH = { 1: [], 2: [], 3: [], 4: [], 5: [], '1_dRN': [], '2_dRN': [], '3_dRN': [], '4_dRN': [] };
for (const f of (await fs.readdir(wDir)).filter((x) => x.endsWith('.json'))) {
  const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) continue;
  const [rows, kl, rf] = await Promise.all([readJson(path.join(wDir, f)), readJson(path.join(pDir, `${sym}.json`)), readJson(path.join(FDIR, `${sym}.json`))]);
  if (!Array.isArray(rows) || !Array.isArray(kl) || !Array.isArray(rf)) continue;
  const dm = new Map(kl.map((r) => [new Date(+r[0]).toISOString().slice(0, 10), +r[4]])), fl = parseFund(rf);
  for (let i = 1; i < rows.length; i++) {
    const [dStr, , , gLS, oiUsd] = rows[i], [dPrev, , , gLSP, oiP] = rows[i - 1];
    const tNow = Date.parse(dStr + 'T00:00:00Z'); if (tNow >= Date.UTC(2025, 0, 1)) continue;
    const pNow = dm.get(dStr), pPrev = dm.get(dPrev);
    if (!(pNow > 0 && pPrev > 0 && +oiUsd > 0 && +oiP > 0 && +gLS > 0 && +gLSP > 0)) continue;
    const chgW = (pNow - pPrev) / pPrev * 100, dOiW = ((+oiUsd / pNow) - (+oiP / pPrev)) / (+oiP / pPrev) * 100;
    const rt = (+gLS / (1 + +gLS)) * 100, dRetW = rt - (+gLSP / (1 + +gLSP)) * 100;
    let fS = 0, fC_ = 0; for (const e of fl) if (e.t >= tNow - 7 * DAY && e.t <= tNow) { fS += e.r; fC_++; }
    if (!(chgW <= -5 && dOiW >= 8 && rt >= 60 && (fC_ ? fS / fC_ * 10000 : 0) >= 1)) continue;
    for (const d of [1, 2, 3, 4, 5]) {
      const pF = dm.get(new Date(tNow + d * DAY).toISOString().slice(0, 10)); if (!(pF > 0)) continue;
      const sr = (pNow - pF) / pNow * 100 - 0.40;
      pdH[d].push(sr); if (dRetW < 0 && d <= 4) pdH[`${d}_dRN`].push(sr);
    }
  }
}
for (const [k, a] of Object.entries(pdH)) console.log(`  PD_BLIND_${k.padEnd(6)} | n=${String(a.length).padStart(3)} avg=${mean(a) >= 0 ? '+' : ''}${mean(a).toFixed(2)}% WR=${(a.filter((x) => x > 0).length / Math.max(1, a.length) * 100).toFixed(1)}% t=${tStat(a).toFixed(2)}`);

// LOAD 18M DATA
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [], coinBySym = new Map();
const syms = [...sSet].sort();
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const klArr = [], oi = {}, rt = {};
    for (const [v, mSub] of VAULTS) { const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]); if (Array.isArray(k)) klArr.push(...k); if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), pxByTs = new Map(), barByTs = new Map(); for (const r of kl) { pxByTs.set(r[0], r[4]); barByTs.set(r[0], r); }
    return { sym, kl, oi, rt, fl: parseFund(rf), pxByTs, barByTs };
  }));
  for (const c of ch) if (c) { loaded.push(c); coinBySym.set(c.sym, c); }
}
const btcM = coinBySym.get('BTCUSDT').pxByTs;
const fC = new Map(), tC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 24][4]) / Math.max(1e-12, kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); } }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);

function collectSet(filterFn, dir, maxH, slFn, tpFn, opts = {}, entryOff = 1) {
  const out = [];
  for (const coin of loaded) {
    if (coin.sym === 'BTCUSDT') continue;
    const { sym, kl, oi, rt, fl, pxByTs } = coin, n = kl.length;
    const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0, last = 0;
    for (let k = 336; k < n - 100; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
      if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1) || ts - last < 24 * HOUR) continue;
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
      const qv24 = qvP[k + 1] - qvP[k + 1 - 24], qv14 = (qvP[k + 1 - 24] - qvP[k + 1 - 336]) / 13;
      const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l), fl_ = flAt(ts), green = c > o;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn && b24 ? (bn - b24) / b24 * 100 : 0;
      let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
      const atr = Math.max(0.005, (atrS / 14) / c);
      const x = { dOi24, dOi6, rt0, dRet24, fr, chg24, qv24, qv14, lW, green, fl: fl_, btc24, atr };
      if (!filterFn(x)) continue;
      const eBar = kl[k + entryOff]; if (!eBar || !(eBar[1] > 0)) continue;
      const ex = runExit(coin, k + entryOff, eBar[0], eBar[1], dir, maxH, slFn(x), tpFn(x), opts);
      if (ex) { last = ts; out.push({ sym, sigTs: ts, entryTs: eBar[0], qtr: qtrOf(ts), ex }); }
    }
  }
  return out;
}

const isU = (x) => (x.dOi24 >= 10 || x.dOi6 >= 6) && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.chg24 > 3 && x.qv24 >= 15e6 && x.dRet24 < 0;
const isS3 = (x) => x.chg24 <= -20 && x.lW >= 0.35 && x.green && x.fl >= 25;
const isPD = (x) => x.chg24 <= -5 && x.dOi24 >= 8 && x.rt0 >= 60 && x.fr >= 1 && x.qv24 >= 15e6 && x.dRet24 < 0;

console.log('\n=== PART 1: UNI_dR0 AUTOPSY UPGRADES (SL15/16, 72h/96h, TP50/NO-TP, BE@15, RUNNER, EX-MEGA!) ===');
const uBase = collectSet(isU, 1, 48, () => 0.20, () => 0.35, { useM5: true });
const rUB = row('UNI BASE (48h SL20/TP35+M5)', uBase, coinBySym);
const uSl16 = collectSet(isU, 1, 48, () => 0.16, () => 0.35, { useM5: true });
row('UNI SL16% (48h TP35+M5)', uSl16, coinBySym, rUB);
const uSl15 = collectSet(isU, 1, 48, () => 0.15, () => 0.35, { useM5: true });
row('UNI SL15% (48h TP35+M5)', uSl15, coinBySym, rUB);
const uBe15 = collectSet(isU, 1, 48, () => 0.20, () => 0.35, { useM5: true, beAtPct: 15 });
row('UNI BE@+15% (48h SL20/TP35)', uBe15, coinBySym, rUB);
const u72Tp50 = collectSet(isU, 1, 72, () => 0.20, () => 0.50, { useM5: true });
row('UNI 72h SL20/TP50+M5', u72Tp50, coinBySym, rUB);
const u72NoTp = collectSet(isU, 1, 72, () => 0.20, () => 0, { useM5: true });
row('UNI 72h SL20 NO-TP+M5', u72NoTp, coinBySym, rUB);
const u96Tp50 = collectSet(isU, 1, 96, () => 0.20, () => 0.50, { useM5: true });
row('UNI 96h SL20/TP50+M5', u96Tp50, coinBySym, rUB);
const uRun = collectSet(isU, 1, 48, () => 0.16, () => 0, { useM5: true, runnerCheckH: 48, runnerMinR: 5, runnerMaxH: 96 });
row('UNI SL16 NO-TP RUN48->96', uRun, coinBySym, rUB);
const uRun50 = collectSet(isU, 1, 48, () => 0.16, () => 0.55, { useM5: true, runnerCheckH: 48, runnerMinR: 5, runnerMaxH: 96 });
row('UNI SL16 TP55 RUN48->96', uRun50, coinBySym, rUB);
const uNoMega = collectSet((x) => isU(x) && x.qv14 < 1000e6, 1, 48, () => 0.20, () => 0.35, { useM5: true });
row('UNI qv14<$1B (ex-ZEC!)', uNoMega, coinBySym, rUB);

console.log('\n=== PART 2: S3_fl25 AUTOPSY UPGRADES (72h HOLD, BTC<=-2%, fl>=40%!) ===');
const sBase = collectSet(isS3, 1, 48, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65));
const rSB = row('S3_fl25 BASE (48h)', sBase, coinBySym);
const s72 = collectSet(isS3, 1, 72, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65));
row('S3_fl25 72h HOLD', s72, coinBySym, rSB);
const sBtc2 = collectSet((x) => isS3(x) && x.btc24 <= -2, 1, 48, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65));
row('S3_fl25 + btc24<=-2% (48h)', sBtc2, coinBySym, rSB);
const sBtc2_72 = collectSet((x) => isS3(x) && x.btc24 <= -2, 1, 72, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65));
row('S3_fl25 + btc24<=-2% (72h)', sBtc2_72, coinBySym, rSB);

console.log('\n=== PART 3: PD_dR<0 AUTOPSY UPGRADES (SL10/12, 36h/48h/72h!) ===');
const pBase = collectSet(isPD, -1, 24, () => 0.15, () => 0.25);
const rPB = row('PD_dR<0 BASE (24h SL15/TP25)', pBase, coinBySym);
const pSl12 = collectSet(isPD, -1, 24, () => 0.12, () => 0.25);
row('PD_dR<0 SL12 (24h TP25)', pSl12, coinBySym, rPB);
const pSl10 = collectSet(isPD, -1, 24, () => 0.10, () => 0.25);
row('PD_dR<0 SL10 (24h TP25)', pSl10, coinBySym, rPB);
const p36 = collectSet(isPD, -1, 36, () => 0.12, () => 0.25);
row('PD_dR<0 36h SL12/TP25', p36, coinBySym, rPB);
const p48 = collectSet(isPD, -1, 48, () => 0.12, () => 0.30);
row('PD_dR<0 48h SL12/TP30', p48, coinBySym, rPB);
const p72 = collectSet(isPD, -1, 72, () => 0.12, () => 0.35);
row('PD_dR<0 72h SL12/TP35', p72, coinBySym, rPB);

console.log('\n=== PART 4: COMBINED CORE25 V2 vs CORE25 BASE (PAIRED BOOTSTRAP + TORTURE!) ===');
const rCB = row('OLD CORE25 (8% 2x)', dedup([...uBase, ...sBase]), coinBySym);
const rCPB = row('OLD CORE25+PD (8% 2x)', dedup([...uBase, ...sBase, ...pBase]), coinBySym);
const rV2_SL16 = row('V2a: UNI(SL16)+S3(72h) (8%2x)', dedup([...uSl16, ...s72]), coinBySym, rCB);
const rV2_72 = row('V2b: UNI(72/50)+S3(72h) (8%2x)', dedup([...u72Tp50, ...s72]), coinBySym, rCB);
const rV2_RUN = row('V2c: UNI(RUN55)+S3(72h) (8%2x)', dedup([...uRun50, ...s72]), coinBySym, rCB);
const rV2_PD = row('V2d: UNI(SL16)+S3(72h)+PD(48/12)', dedup([...uSl16, ...s72, ...p48]), coinBySym, rCPB);
const rV2_P72 = row('V2e: UNI(72/50)+S3(72h)+PD(36/12)', dedup([...u72Tp50, ...s72, ...p36]), coinBySym, rCPB);
const rV2_P36 = row('V2f: UNI(SL16)+S3(72h)+PD(36/12)', dedup([...uSl16, ...s72, ...p36]), coinBySym, rCPB);
const rV2_RPD = row('V2g: UNI(RUN55)+S3(72)+PD(36/12)', dedup([...uRun50, ...s72, ...p36]), coinBySym, rCPB);

// TORTURE on top 2 V2 candidates (+0.35% chase, 5% SL, 0.60% RT!)
const uT = collectSet(isU, 1, 72, () => 0.20, () => 0.50, { useM5: true, chasePct: 0.35, slSlip: 0.05, rtFee: 0.60 });
const uTS16 = collectSet(isU, 1, 48, () => 0.16, () => 0.35, { useM5: true, chasePct: 0.35, slSlip: 0.05, rtFee: 0.60 });
const sT72 = collectSet(isS3, 1, 72, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65), { chasePct: 0.35, slSlip: 0.05, rtFee: 0.60 });
const pT36 = collectSet(isPD, -1, 36, () => 0.12, () => 0.25, { chasePct: 0.35, slSlip: 0.05, rtFee: 0.60 });
console.log('\n=== PART 5: TORTURE (+0.35% chase, 5% SL, 0.60% RT!) ===');
row('TORT V2b: UNI(72/50)+S3(72h)', dedup([...uT, ...sT72]), coinBySym);
row('TORT V2e: UNI(72/50)+S3(72)+PD36', dedup([...uT, ...sT72, ...pT36]), coinBySym);
row('TORT V2f: UNI(SL16)+S3(72)+PD36', dedup([...uTS16, ...sT72, ...pT36]), coinBySym);
