/**
 * PHASE 169 — DESTROY & VERIFY PHASE 168 DISCOVERIES (NON-OVERLAP, 5Y BLIND, PLATEAU, TORTURE)
 *
 * ZERO edits to stateMachine.js or ANY locked gainer!
 * Tests:
 *  1) S2 DEAD-WEIGHT AUTOPSY: Split S2 by (chg24 > 3% vs <= 3%) and (qv >= 15M vs 5M-15M) — exact EX-T10!
 *  2) SQZ_FAST6 NON-OVERLAP (FAST6 \ S2), chg>3 variant, M5 variant, plateau grid, & 5% SL torture!
 *  3) SQZ_OI5_WH1 NON-OVERLAP (whale<1 && retail>40), SQZ_B1 NON-OVERLAP (oi 5-10% or f -1..-2bp)!
 *  4) POSF_DUMP_S (4/4 Qs short!) torture: exit sweep, 5% & 10% SL overshoot, plateau grid,
 *     AND 150-coin 5Y WEEKLY BLIND cross-validation (metrics_5y_weekly 2022-24 vs 2025-26)!
 *  5) Exact daily ρ(S1, POSF_DUMP_S, FAST6_ONLY, S3, BTC) + clean upgraded multi-sleeve portfolio
 *     with 5,000-path paired bootstrap vs TRIO 40/30/30!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const QTRS = ['H2_25', 'H1_26', 'Q3_26', 'Q4_26'];
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const DAYS_SPAN = Math.round((d1 - d0) / DAY) + 1;
const qtrOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : ts < Date.UTC(2026, 9, 1) ? 'Q3_26' : 'Q4_26');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const corr = (a, b) => {
  const ma = mean(a), mb = mean(b); let n = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; n += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? n / Math.sqrt(da * db) : 0;
};
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function agg1h(kl) {
  const mp = new Map();
  for (const r of kl) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function runExit(coin, k, fi, ts, ePx, dir, maxH, slFrac, tpFrac, useM5 = false, slSlip = 0.02, rtFee = 0.40) {
  const { kl, oi, fl, pxByTs } = coin;
  const sl = dir > 0 ? ePx * (1 - slFrac) : ePx * (1 + slFrac);
  const tp = tpFrac > 0 ? (dir > 0 ? ePx * (1 + tpFrac) : ePx * (1 - tpFrac)) : 0;
  let cf = 0, q = fi + 1;
  for (let f = 1; f <= maxH; f++) {
    const br = kl[k + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = dir > 0 ? -cf * 100 : cf * 100;
    if (dir > 0) {
      if (l <= sl) { const xp = Math.min(sl, o) * (1 - slSlip); return { r: Math.max(-100, (xp - ePx) / ePx * 100 + fAcc - rtFee), re: 'SL', exitTs: bts, slFrac, holdH: f }; }
      if (tp > 0 && h >= tp) return { r: tpFrac * 100 + fAcc - rtFee, re: 'TP', exitTs: bts, slFrac, holdH: f };
    } else {
      if (h >= sl) { const xp = Math.max(sl, o) * (1 + slSlip); return { r: Math.max(-100, (ePx - xp) / ePx * 100 + fAcc - rtFee), re: 'SL', exitTs: bts, slFrac, holdH: f }; }
      if (tp > 0 && l <= tp) return { r: tpFrac * 100 + fAcc - rtFee, re: 'TP', exitTs: bts, slFrac, holdH: f };
    }
    const curR = dir > 0 ? (c - ePx) / ePx * 100 : (ePx - c) / ePx * 100;
    if (useM5 && dir > 0 && f >= 4 && curR < -5) {
      const oiN = +oi[bts], oi4 = +oi[bts - 4 * HOUR], p4 = pxByTs.get(bts - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && p4 > 0 ? ((oiN / c) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), re: 'M5', exitTs: bts, slFrac, holdH: f };
    }
    if (f === maxH) return { r: Math.max(-100, curR + fAcc - rtFee), re: 'TIME', exitTs: bts, slFrac, holdH: f };
  }
  return null;
}

function sim(evs, { lev = 2, slotFrac = 0.08, maxTot = 0.64, maxConc = 8, maxPer12h = 3, heatCap = 0 } = {}) {
  const list = [...evs].sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, sumR = 0, slCnt = 0;
  const exTrades = [];
  const fl = (ts) => {
    for (let i = act.length - 1; i >= 0; i--) if (act[i].ex.exitTs <= ts) {
      const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq;
      eq += pnl; if (eq <= 100) eq = Math.max(0, eq);
      if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100);
      const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10);
      daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev));
      if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r);
      if (o.ex.re === 'SL') slCnt++;
      sumR += o.ex.r; exTrades.push({ sym: o.sym, ts: o.ts, r: o.ex.r, qtr: o.qtr });
      n++; open.delete(o.sym); act.splice(i, 1);
    }
  };
  for (const t of list) {
    fl(t.ts); if (eq <= 100 || open.has(t.sym) || act.length >= maxConc) continue;
    while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift();
    if (recent.length >= maxPer12h) continue;
    let m = Math.min(eq * slotFrac, Math.max(0, eq * maxTot - act.reduce((s, o) => s + o.m, 0)));
    if (heatCap > 0) { const h = act.reduce((s, o) => s + o.not * o.ex.slFrac, 0); m = Math.min(m, Math.max(0, (eq * heatCap - h) / (lev * t.ex.slFrac))); }
    if (m < 10) continue;
    const o = { sym: t.sym, ts: t.ts, qtr: t.qtr, ex: t.ex, m, not: m * lev }; open.set(t.sym, o); act.push(o); recent.push(t.ts);
  }
  fl(Infinity);
  const drs = []; for (let d = d0; d <= d1; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  const qRes = {}; for (const q of QTRS) { const s = exTrades.filter((x) => x.qtr === q); qRes[q] = { n: s.length, avg: s.length ? mean(s.map((x) => x.r)) : 0 }; }
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? sumR / n : 0, eq, dd, sr: std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0, slCnt, drs, qRes, exTrades };
}
function printRow(nm, evs, cfg = {}) {
  const r = sim(evs, cfg);
  const top10 = new Set([...r.exTrades].sort((a, b) => b.r - a.r).slice(0, 10).map((x) => `${x.sym}:${x.ts}`));
  const ex = sim(evs.filter((e) => !top10.has(`${e.sym}:${e.ts}`)), cfg);
  const qs = QTRS.map((q) => `${r.qRes[q].avg >= 0 ? '+' : ''}${r.qRes[q].avg.toFixed(1)}(${r.qRes[q].n})`).join(' ');
  const q4 = QTRS.every((q) => r.qRes[q].n > 0 && r.qRes[q].avg > 0) ? '★' : ' ';
  console.log(`${q4}${nm.padEnd(39)}|${String(r.n).padStart(4)} WR:${r.wr.toFixed(1).padStart(4)}% PF:${r.pf.toFixed(2).padStart(4)} avg:${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2).padStart(5)}% SL:${String(r.slCnt).padStart(2)} | $${String(Math.round(r.eq)).padStart(6)} DD:${r.dd.toFixed(1).padStart(4)}% SR:${r.sr.toFixed(2).padStart(5)} | EX10:$${String(Math.round(ex.eq)).padStart(5)}/${ex.sr.toFixed(2).padStart(5)} | ${qs}`);
  return r;
}

let seed = 169169; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function bootPair(ra, rb) { let wE = 0, wS = 0; const N = ra.length, B = 14; for (let p = 0; p < 5000; p++) { let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0; for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { const a = ra[(i0 + j) % N], b = rb[(i0 + j) % N]; ea *= Math.max(0.01, 1 + a); eb *= Math.max(0.01, 1 + b); sa += a; s2a += a * a; sb += b; s2b += b * b; } } if (ea > eb) wE++; if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wS++; } return `P(Eq)=${(wE / 50).toFixed(1)}% P(SR)=${(wS / 50).toFixed(1)}%`; }

const t0 = Date.now();
const sSet = new Set();
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [];
const syms = [...sSet].sort();
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const klArr = [], oi = {}, wh = {}, rt = {};
    for (const [v, mSub] of VAULTS) {
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, mSub, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.whale1h) Object.assign(wh, m.whale1h); if (m?.retail1h) Object.assign(rt, m.retail1h);
    }
    const rf = await readJson(path.join(FDIR, `${sym}.json`));
    if (klArr.length < 2000 || Object.keys(oi).length < 500) return null;
    const kl = agg1h(klArr), pxByTs = new Map(); for (let j = 0; j < kl.length; j++) pxByTs.set(+kl[j][0], +kl[j][4]);
    return { sym, kl, oi, wh, rt, fl: parseFund(rf), pxByTs };
  }));
  for (const c of ch) if (c) loaded.push(c);
}
const fC = new Map(), tC = new Map();
for (const { kl } of loaded) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const btcCoin = loaded.find((x) => x.sym === 'BTCUSDT'), btcM = new Map((btcCoin?.kl || []).map((r) => [r[0], r[4]]));
const btc1dRaw = await readJson(path.join(CACHE, 'frontier_data/all697_perp_1d/BTCUSDT.json'));
const btcDayMap = new Map(); if (Array.isArray(btc1dRaw)) for (const r of btc1dRaw) btcDayMap.set(new Date(+r[0]).toISOString().slice(0, 10), +r[4]);
const btcDaily = []; for (let d = d0; d <= d1; d += DAY) { const p1 = btcDayMap.get(new Date(d).toISOString().slice(0, 10)), p0 = btcDayMap.get(new Date(d - DAY).toISOString().slice(0, 10)); btcDaily.push(p1 > 0 && p0 > 0 ? (p1 - p0) / p0 : 0); }

const collect = (specList) => {
  const out = specList.map(() => []);
  for (const coin of loaded) {
    const { sym, kl, oi, wh, rt, fl, pxByTs } = coin, n = kl.length;
    const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    const lasts = specList.map(() => 0);
    let fi = 0;
    for (let k = 48; k < n - 52; k++) {
      const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
      if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
      const oi0 = +oi[ts], oi6 = +oi[ts - 6 * HOUR], oi24 = +oi[ts - DAY];
      const p6 = pxByTs.get(ts - 6 * HOUR), p24 = pxByTs.get(ts - DAY);
      const rt0 = +rt[ts] || 0, wh0 = +wh[ts] || 0;
      const dOi24 = oi0 > 0 && oi24 > 0 && p24 > 0 ? ((oi0 / c) - (oi24 / p24)) / (oi24 / p24) * 100 : NaN;
      const dOi6 = oi0 > 0 && oi6 > 0 && p6 > 0 ? ((oi0 / c) - (oi6 / p6)) / (oi6 / p6) * 100 : NaN;
      const chg24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const chg6 = p6 > 0 ? (c - p6) / p6 * 100 : NaN;
      const qv = qvP[k + 1] - qvP[k + 1 - 24];
      const lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l);
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
      const fl_ = flAt(ts), green = c > o, ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(+kl[j][2] - +kl[j][3], Math.abs(+kl[j][2] - +kl[j - 1][4]), Math.abs(+kl[j][3] - +kl[j - 1][4]));
      const atr = Math.max(0.005, (atrS / 14) / c);
      const x = { dOi24, dOi6, rt0, wh0, fr, chg24, chg6, qv, lW, green, fl: fl_, btc24, atr };
      for (let i = 0; i < specList.length; i++) {
        const [, fn, dir, maxH, slV, tpV, useM5, slip, fee] = specList[i];
        if (ts - lasts[i] < 24 * HOUR || !fn(x)) continue;
        const slF = typeof slV === 'function' ? slV(x) : slV;
        const tpF = typeof tpV === 'function' ? tpV(x) : tpV;
        const ex = runExit(coin, k, fi, ts, ePx, dir, maxH, slF, tpF, useM5, slip ?? 0.02, fee ?? 0.40);
        if (ex) { lasts[i] = ts; out[i].push({ sym, ts, qtr: qtrOf(ts), ex, chg24, qv }); }
      }
    }
  }
  return out;
};

const isS2 = (x) => x.dOi24 >= 10 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.qv >= 5e6;
const isS1 = (x) => isS2(x) && x.chg24 > 3 && x.qv >= 15e6;
const isF6 = (x) => x.dOi6 >= 6 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -2 && x.qv >= 5e6;
const isPD = (x) => x.chg24 <= -5 && x.dOi24 >= 8 && x.rt0 >= 60 && x.fr >= 1 && x.qv >= 5e6;
const isL7 = (x) => x.chg24 <= -20 && x.lW >= 0.35 && x.green && x.fl >= 20 && x.btc24 > -3;

const SPECS = [
  ['S1_BASE (M5, 2%SL)', isS1, 1, 48, 0.20, 0.35, true, 0.02, 0.40],
  ['S1_TORTURE (M5, 5%SL)', isS1, 1, 48, 0.20, 0.35, true, 0.05, 0.40],
  ['S2_ALL (X10)', isS2, 1, 24, 0.15, 0, false, 0.02, 0.40],
  ['S2_ONLY_CHG>3_QV>=15M (X10)', isS1, 1, 24, 0.15, 0, false, 0.02, 0.40],
  ['S2_ONLY_CHG>3_QV5-15M (X10)', (x) => isS2(x) && x.chg24 > 3 && x.qv < 15e6, 1, 24, 0.15, 0, false, 0.02, 0.40],
  ['S2_ONLY_CHG<=3 (X10)', (x) => isS2(x) && x.chg24 <= 3, 1, 24, 0.15, 0, false, 0.02, 0.40],
  ['S2_ONLY_CHG>0_ALLQV (X10)', (x) => isS2(x) && x.chg24 > 0, 1, 24, 0.15, 0, false, 0.02, 0.40],
  ['S2_ONLY_CHG<=0 (X10)', (x) => isS2(x) && x.chg24 <= 0, 1, 24, 0.15, 0, false, 0.02, 0.40],
  // FAST6 strictly isolated!
  ['F6_ALL (X10)', isF6, 1, 24, 0.15, 0, false, 0.02, 0.40],
  ['F6_ONLY_NOT_S2 (dOi24<10!)', (x) => isF6(x) && x.dOi24 < 10, 1, 24, 0.15, 0, false, 0.02, 0.40],
  ['F6_CHG>3_QV15 (X10)', (x) => isF6(x) && x.chg24 > 3 && x.qv >= 15e6, 1, 24, 0.15, 0, false, 0.02, 0.40],
  ['F6_CHG>3_QV15 (X2+M5)', (x) => isF6(x) && x.chg24 > 3 && x.qv >= 15e6, 1, 48, 0.20, 0.35, true, 0.02, 0.40],
  ['F6_CHG>3_QV15 (X2+M5, 5%SL)', (x) => isF6(x) && x.chg24 > 3 && x.qv >= 15e6, 1, 48, 0.20, 0.35, true, 0.05, 0.40],
  ['F6_ONLY_NOT_S1_CHG>3 (X2+M5)', (x) => isF6(x) && x.chg24 > 3 && x.qv >= 15e6 && !(x.dOi24 >= 10), 1, 48, 0.20, 0.35, true, 0.02, 0.40],
  ['F6_CHG>3_NO_RT_CHECK?!', (x) => x.dOi6 >= 6 && x.rt0 > 40 && x.fr <= -2 && x.chg24 > 3 && x.qv >= 15e6, 1, 24, 0.15, 0, false, 0.02, 0.40],
  // Whale & B1 strict non-overlap!
  ['WH1_ONLY_RET>40 (wh<1,oi>=5,f<=-1)', (x) => x.dOi24 >= 5 && x.wh0 > 0 && x.wh0 < 1.0 && x.rt0 > 40 && x.fr <= -1 && x.chg24 > 0 && x.qv >= 10e6, 1, 24, 0.15, 0, false, 0.02, 0.40],
  ['WH1_ONLY_RET<=40 (wh<1,oi>=5,f<=-1)', (x) => x.dOi24 >= 5 && x.wh0 > 0 && x.wh0 < 1.0 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -1 && x.chg24 > 0 && x.qv >= 10e6, 1, 24, 0.15, 0, false, 0.02, 0.40],
  ['B1_ONLY_NOT_S2 (oi5-10|f-1..-2)', (x) => x.dOi24 >= 5 && x.rt0 > 0 && x.rt0 <= 40 && x.fr <= -1 && x.qv >= 5e6 && !(x.dOi24 >= 10 && x.fr <= -2), 1, 24, 0.15, 0, false, 0.02, 0.40],
  // POSF_DUMP_S full torture & exit sweep!
  ['PD_BASE (24h SL15/TP25)', isPD, -1, 24, 0.15, 0.25, false, 0.02, 0.40],
  ['PD_NOTP24 (24h SL15)', isPD, -1, 24, 0.15, 0, false, 0.02, 0.40],
  ['PD_48H (SL15/TP30)', isPD, -1, 48, 0.15, 0.30, false, 0.02, 0.40],
  ['PD_48H_NOTP (SL20)', isPD, -1, 48, 0.20, 0, false, 0.02, 0.40],
  ['PD_SL15_5%SL_TORTURE', isPD, -1, 24, 0.15, 0.25, false, 0.05, 0.40],
  ['PD_SL15_10%SL_TORTURE', isPD, -1, 24, 0.15, 0.25, false, 0.10, 0.40],
  ['PD_STRICT (c<=-8,oi>=10,r>=65,f>=1)', (x) => x.chg24 <= -8 && x.dOi24 >= 10 && x.rt0 >= 65 && x.fr >= 1 && x.qv >= 5e6, -1, 48, 0.15, 0.30, false, 0.02, 0.40],
  ['PD_NO_RET (c<=-5,oi>=8,f>=1)', (x) => x.chg24 <= -5 && x.dOi24 >= 8 && x.fr >= 1 && x.qv >= 10e6, -1, 24, 0.15, 0.25, false, 0.02, 0.40],
  ['PD_NO_FUND (c<=-5,oi>=8,r>=60)', (x) => x.chg24 <= -5 && x.dOi24 >= 8 && x.rt0 >= 60 && x.qv >= 10e6, -1, 24, 0.15, 0.25, false, 0.02, 0.40],
  ['PD_QV15 (c<=-5,oi>=8,r>=60,f>=1,q15)', (x) => x.chg24 <= -5 && x.dOi24 >= 8 && x.rt0 >= 60 && x.fr >= 1 && x.qv >= 15e6, -1, 24, 0.15, 0.25, false, 0.02, 0.40],
  ['S3_BASE (L7 BTC CALM X4)', isL7, 1, 48, (x) => clamp(x.atr * 4, 0.10, 0.30), (x) => clamp(x.atr * 8, 0.20, 0.65), false, 0.02, 0.40],
];

const B = collect(SPECS);
console.log(`Loaded ${loaded.length} coins (${((Date.now() - t0) / 1000).toFixed(1)}s)\n`);
console.log('=== PART 1–4: STRICT NON-OVERLAP, S2 DEAD-WEIGHT & POSF_DUMP_S TORTURE (2x, 8% slot, 0.40%RT+2%SL) ===');
const R = {};
for (let i = 0; i < SPECS.length; i++) R[SPECS[i][0]] = printRow(SPECS[i][0], B[i]);

// PART 4B: Plateau checks for F6 (dOi6 x fr) and PD (chg24 x ret)
console.log('\n=== PART 4B: FAST6 PLATEAU (dOi6 >= X, fr <= Y, rt<=40, chg>3, qv>=15M, 48h X2+M5) ===');
for (const dOiT of [4, 6, 8, 10]) {
  const row = [];
  for (const fT of [-1, -1.5, -2, -3]) {
    const ev = collect([['p', (x) => x.dOi6 >= dOiT && x.fr <= fT && x.rt0 > 0 && x.rt0 <= 40 && x.chg24 > 3 && x.qv >= 15e6, 1, 48, 0.20, 0.35, true, 0.02, 0.40]])[0];
    const r = sim(ev);
    row.push(`f<=${String(fT).padStart(4)}: PF${r.pf.toFixed(2)}(${String(r.n).padStart(3)})`);
  }
  console.log(`  dOi6>=${String(dOiT).padStart(2)}% | ${row.join(' | ')}`);
}
console.log('\n=== PART 4C: POSF_DUMP_S PLATEAU (chg24 <= X, ret >= Y, dOi24>=8, f>=1, qv>=5M, 24h SL15/TP25) ===');
for (const chgT of [-3, -5, -8, -10]) {
  const row = [];
  for (const rtT of [50, 55, 60, 65]) {
    const ev = collect([['p', (x) => x.chg24 <= chgT && x.rt0 >= rtT && x.dOi24 >= 8 && x.fr >= 1 && x.qv >= 5e6, -1, 24, 0.15, 0.25, false, 0.02, 0.40]])[0];
    const r = sim(ev);
    row.push(`r>=${rtT}: PF${r.pf.toFixed(2)}(${String(r.n).padStart(3)})`);
  }
  console.log(`  chg<=${String(chgT).padStart(3)}% | ${row.join(' | ')}`);
}

// PART 4D: 5Y WEEKLY BLIND CROSS-VALIDATION FOR POSF_DUMP_S (2022-24 BLIND vs 2025-26)!!
console.log('\n=== PART 4D: 5Y WEEKLY BLIND CROSS-VALIDATION FOR POSF_DUMP_S (metrics_5y_weekly, 150c) ===');
const wDir = path.join(CACHE, 'frontier_data/metrics_5y_weekly');
const pDir = path.join(CACHE, 'frontier_data/all697_perp_1d');
const wFiles = (await fs.readdir(wDir)).filter((f) => f.endsWith('.json'));
const wBins = { ALL: [], BLIND_22_24: [], H25_26: [], CTRL_SHORT_ALL: [] };
for (const f of wFiles) {
  const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) continue;
  const rows = await readJson(path.join(wDir, f));
  const kl = await readJson(path.join(pDir, `${sym}.json`));
  const rf = await readJson(path.join(FDIR, `${sym}.json`));
  if (!Array.isArray(rows) || !Array.isArray(kl) || !Array.isArray(rf)) continue;
  // schema [dStr, topPosLS, topAcctLS, globalAcctLS, oiUsd, takerLS]
  const dm = new Map(kl.map((r) => [new Date(+r[0]).toISOString().slice(0, 10), +r[4]]));
  const fl = parseFund(rf);
  for (let i = 1; i < rows.length; i++) {
    const [dStr, , , gLS, oiUsd] = rows[i];
    const [dPrev, , , , oiPrev] = rows[i - 1];
    const tNow = Date.parse(dStr + 'T00:00:00Z'), tPrev = Date.parse(dPrev + 'T00:00:00Z');
    const pNow = dm.get(dStr), pPrev = dm.get(dPrev);
    const dNext = new Date(tNow + 7 * DAY).toISOString().slice(0, 10), pNext = dm.get(dNext);
    if (!(pNow > 0 && pPrev > 0 && pNext > 0 && +oiUsd > 0 && +oiPrev > 0 && +gLS > 0)) continue;
    const chgW = (pNow - pPrev) / pPrev * 100;
    const dOiCnsW = ((+oiUsd / pNow) - (+oiPrev / pPrev)) / (+oiPrev / pPrev) * 100;
    const retPct = (+gLS / (1 + +gLS)) * 100;
    let fSum = 0, fCnt = 0; for (const e of fl) if (e.t >= tNow - 7 * DAY && e.t <= tNow) { fSum += e.r; fCnt++; }
    const fBps = fCnt ? (fSum / fCnt) * 10000 : 0;
    let fFwd = 0; for (const e of fl) if (e.t > tNow && e.t <= tNow + 7 * DAY) fFwd += e.r;
    const shortRet = (pNow - pNext) / pNow * 100 + fFwd * 100 - 0.40;
    wBins.CTRL_SHORT_ALL.push(shortRet);
    if (chgW <= -5 && dOiCnsW >= 8 && retPct >= 60 && fBps >= 1) {
      wBins.ALL.push(shortRet);
      if (tNow < Date.UTC(2025, 0, 1)) wBins.BLIND_22_24.push(shortRet);
      else wBins.H25_26.push(shortRet);
    }
  }
}
for (const [k, a] of Object.entries(wBins)) {
  const wr = a.length ? a.filter((x) => x > 0).length / a.length * 100 : 0;
  console.log(`  W_POSF_${k.padEnd(16)} | n=${String(a.length).padStart(5)} avg=${(mean(a) >= 0 ? '+' : '') + mean(a).toFixed(2)}% WR=${wr.toFixed(1)}%`);
}

// PART 5: Correlations & Upgraded Portfolio Test (S1 + F6_CHG3? + S3 + PD?)
console.log('\n=== PART 5: CORRELATION MATRIX & UPGRADED PORTFOLIO (TRIO vs QUAD vs S1+F6+S3) ===');
const rS1 = R['S1_BASE (M5, 2%SL)'], rS2 = R['S2_ONLY_CHG>3_QV>=15M (X10)'], rF6 = R['F6_CHG>3_QV15 (X2+M5)'], rS3 = R['S3_BASE (L7 BTC CALM X4)'], rPD = R['PD_BASE (24h SL15/TP25)'], rOldS2 = R['S2_ALL (X10)'];
console.log(`  ρ(S1, F6_X2)=${corr(rS1.drs, rF6.drs).toFixed(3)} | ρ(S1, PD)=${corr(rS1.drs, rPD.drs).toFixed(3)} | ρ(S3, PD)=${corr(rS3.drs, rPD.drs).toFixed(3)} | ρ(PD, BTC)=${corr(rPD.drs, btcDaily).toFixed(3)} | ρ(F6_X2, BTC)=${corr(rF6.drs, btcDaily).toFixed(3)}`);

const blend = (arr, ws) => arr[0].map((_, i) => arr.reduce((s, r, j) => s + r[i] * ws[j], 0));
function showBlend(nm, drs) {
  let e = 1000, pk = 1000, dd = 0; for (const r of drs) { e *= Math.max(0.01, 1 + r); if (e > pk) pk = e; dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 1000) ** (365 / drs.length) - 1) * 100;
  const sr = std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0;
  console.log(`  ${nm.padEnd(38)} | $${String(Math.round(e)).padStart(7)} (${cagr.toFixed(0).padStart(4)}% CAGR) DD:${dd.toFixed(1).padStart(5)}% SR:${sr.toFixed(2)}`);
  return drs;
}
const trioBase = showBlend('OLD TRIO 40/30/30 (8% 2x)', blend([rS1.drs, rOldS2.drs, rS3.drs], [0.4, 0.3, 0.3]));
const cleanTrio = showBlend('CLEAN TRIO S1/S2c3/S3 (8% 2x)', blend([rS1.drs, rS2.drs, rS3.drs], [0.4, 0.3, 0.3]));
const quad1 = showBlend('QUAD S1/F6c3/S3/PD 35/25/25/15 (8% 2x)', blend([rS1.drs, rF6.drs, rS3.drs, rPD.drs], [0.35, 0.25, 0.25, 0.15]));
const s1a = sim(B[0], { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 });
const s2a = sim(B[2], { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 });
const s2c = sim(B[3], { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 });
const f6a = sim(B[11], { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 });
const s3a = sim(B[28], { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 });
const pda = sim(B[18], { lev: 2, slotFrac: 0.15, maxTot: 0.90, heatCap: 0.25 });
const old15 = showBlend('OLD TRIO 40/30/30 (15% 2x H25)', blend([s1a.drs, s2a.drs, s3a.drs], [0.4, 0.3, 0.3]));
const cln15 = showBlend('CLEAN TRIO S1/S2c3/S3 (15% 2x H25)', blend([s1a.drs, s2c.drs, s3a.drs], [0.4, 0.3, 0.3]));
const qd15 = showBlend('QUAD S1/F6c3/S3/PD 35/25/25/15 (15% 2x)', blend([s1a.drs, f6a.drs, s3a.drs, pda.drs], [0.35, 0.25, 0.25, 0.15]));
console.log(`  Boot CLEAN_TRIO vs OLD_TRIO (8% 2x):   ${bootPair(cleanTrio, trioBase)}`);
console.log(`  Boot QUAD vs OLD_TRIO (8% 2x):         ${bootPair(quad1, trioBase)}`);
console.log(`  Boot QUAD vs OLD_TRIO (15% 2x H25):    ${bootPair(qd15, old15)}`);
console.log(`  Boot CLEAN vs OLD_TRIO (15% 2x H25):   ${bootPair(cln15, old15)}`);
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
