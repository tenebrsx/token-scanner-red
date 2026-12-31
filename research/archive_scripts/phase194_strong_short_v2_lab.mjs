/**
 * PHASE 194 — STRONG_SHORT V2 LAB (18M real OI/retail/whale + 6Y 695c + 5Y blind M5Y)
 *
 * Follows AGENTS.md No Premature Kills + Brutal Anti-Overfit Torture Gates:
 *   PART 1 (18M 185c, honest k=48, real 1h OI + retail + whale1h):
 *     - Exact ablation from base STRONG_SHORT proxy (belowVwap, chg4<0, red candle)
 *       through: fr>=1bp, fr>=3bp, sl<=12% skip, z-score buckets, dOi24>=8/0,
 *       rt0>=60, dRet24<0, greenBr>=25%, dWh24<0, whale0<1.0, SHORT_COVERING veto (dOi4<0 & chg4>0)
 *     - Horizon x SL/TP grid: 8h TP1->BE, 24h, 36h, 48h, 72h (SL8/12/15, TP16/25/30)
 *     - 2D SHORT interaction cube across ~95k liquid 12h snapshots (hunting ANY 3/3 half-year edge!)
 *   PART 2 (6Y 695c zero-survivorship incl. 223 unseen listings):
 *     - OHLC+funding STRONG_SHORT V2 rules: zScore, chg24, fr>=+1/+3/+5, greenBr>=25/40/55,
 *       VIX<22 vs >=22, 8h/24h/36h/48h/72h, H1(21-23) / H2(24-26) / UNSEEN_224
 *     - Honest inverted LONG check for base dump-short vs crowded pump-short!
 *   PART 3 (5Y blind M5Y 2022-2024, exact rows[i][1] whalePosLS & rows[i][3] globalLS_ratio):
 *     - Verify every 18M SHORT survivor truly out-of-sample (2022-24, 1d/2d/3d/4d)!
 *
 * ZERO edits to ANY live file or locked gainer.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const A1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const UNSEEN_KL = path.join(CACHE, 'unseen_2025_2026_listings/klines1h');
const UNSEEN_F = path.join(CACHE, 'unseen_2025_2026_listings/funding');
const FDATA = path.join(CACHE, 'frontier_data');
const M5Y_DIR = path.join(FDATA, 'metrics_5y_weekly');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const d18Start = Date.UTC(2025, 6, 1), d18End = Date.UTC(2026, 11, 25);
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 120;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tStat = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0);
const dk = (ts) => new Date(ts).toISOString().slice(0, 10);
const half18 = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
const vixByDay = new Map();
const vixTxt = await fs.readFile(path.join(FDATA, 'fred_VIXCLS.csv'), 'utf8').catch(() => '');
let lastV = NaN;
for (const ln of vixTxt.split('\n').slice(1)) { const [d, v] = ln.trim().split(','); if (!d) continue; const nv = Number(v); if (Number.isFinite(nv) && nv > 0) lastV = nv; if (Number.isFinite(lastV)) vixByDay.set(d, lastV); }
const getVix = (ts) => { for (let i = 1; i <= 5; i++) { const v = vixByDay.get(dk(ts - i * DAY)); if (Number.isFinite(v)) return v; } return NaN; };

function runEx(kl, fl, eIdx, eTs, ePx, dir, maxH, slF, tpF, { slSlip = 0.02, rtFee = 0.40, tp1Be = false } = {}) {
  let sl = dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF);
  const tp = tpF > 0 ? (dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF)) : 0;
  const tp1 = tp1Be && tpF > 0 ? (dir > 0 ? ePx * (1 + tpF * 0.5) : ePx * (1 - tpF * 0.5)) : 0;
  let tp1Hit = false, q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = (dir > 0 ? -cf : cf) * 100, hr = f + 1;
    if (dir > 0 ? l <= sl : h >= sl) {
      const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip));
      const leg2 = (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100;
      const g = tp1Hit ? (tpF * 50 * 0.5 + leg2 * 0.5) : leg2;
      return { r: Math.max(-100, g + fAcc - rtFee), exitTs: bts + HOUR, re: tp1Hit ? 'BE' : 'SL' };
    }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) {
      const g = tp1Hit ? (tpF * 50 * 0.5 + tpF * 100 * 0.5) : tpF * 100;
      return { r: g + fAcc - rtFee, exitTs: bts + HOUR, re: 'TP' };
    }
    if (tp1Be && !tp1Hit && (dir > 0 ? h >= tp1 : l <= tp1)) { tp1Hit = true; sl = ePx; }
    if (hr === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
      const leg2 = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
      const g = tp1Hit ? (tpF * 50 * 0.5 + leg2 * 0.5) : leg2;
      return { r: Math.max(-100, g + (dir > 0 ? -cf : cf) * 100 - rtFee), exitTs: bts + HOUR, re: 'TIME' };
    }
  }
  return null;
}

const fmt18 = (nm, a) => {
  if (!a.length) return console.log(`  ${nm.padEnd(32)} | n=  0`);
  const rs = a.map((x) => x.r), w = rs.filter((r) => r > 0).length;
  const gw = rs.filter((r) => r > 0).reduce((s, r) => s + r, 0), gl = Math.abs(rs.filter((r) => r <= 0).reduce((s, r) => s + r, 0));
  const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => { const s = a.filter((x) => x.half === h); return `${h.slice(0, 2)}${h.slice(3)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`; }).join(' ');
  const g3 = ['H2_25', 'H1_26', 'H2_26'].filter((h) => { const s = a.filter((x) => x.half === h); return s.length > 0 && mean(s.map((x) => x.r)) > 0; }).length;
  console.log(`  ${nm.padEnd(32)} | n=${String(a.length).padStart(4)} WR:${(w / a.length * 100).toFixed(1)}% PF:${(gl ? gw / gl : 99).toFixed(2)} avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} [${g3}/3] | ${hs}`);
};

const t0 = Date.now();
// ============================================================
// PART 1: 18M (185c, k=48, REAL 1h OI + RETAIL + WHALE1H)
// ============================================================
const agg1h = (kl) => {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};
const sSet18 = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet18.add(s); }
const loaded18 = [], cbs18 = new Map(), syms18 = [...sSet18].sort();
for (let i = 0; i < syms18.length; i += 30) {
  const ch = await Promise.all(syms18.slice(i, i + 30).map(async (sym) => {
    const klArr = [], oi = {}, rt = {}, wh = {};
    for (const [v, ms] of VAULTS) { const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]); if (Array.isArray(k)) klArr.push(...k); if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); if (m?.whale1h) Object.assign(wh, m.whale1h); }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map(); for (const r of kl) px.set(r[0], r[4]);
    return { sym, kl, oi, rt, wh, fl: parseFund(await readJson(path.join(FDIR, `${sym}.json`))), px };
  }));
  for (const c of ch) if (c) { loaded18.push(c); cbs18.set(c.sym, c); }
}
const fC18 = new Map(), tC18 = new Map(), gC18 = new Map(), btc18 = cbs18.get('BTCUSDT').px;
for (const { kl, sym } of loaded18) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], ch = (kl[k][4] - kl[k - 24][4]) / kl[k - 24][4] * 100; tC18.set(ts, (tC18.get(ts) || 0) + 1); if (ch <= -8) fC18.set(ts, (fC18.get(ts) || 0) + 1); if (ch > 0) gC18.set(ts, (gC18.get(ts) || 0) + 1); } }
const fl18 = (ts) => (tC18.get(ts) ? (fC18.get(ts) || 0) / tC18.get(ts) * 100 : 0);
const gr18 = (ts) => (tC18.get(ts) ? (gC18.get(ts) || 0) / tC18.get(ts) * 100 : 50);
console.log(`Loaded ${loaded18.length} 18M coins (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

const B = {};
const addB = (id, sym, ts, r, lm, cd = 24 * HOUR) => {
  if (ts - (lm[id] || 0) < cd) return;
  lm[id] = ts; (B[id] ||= []).push({ sym, ts, half: half18(ts), r });
};
const cubeS = [];

for (const coin of loaded18) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, oi, rt, wh, fl, px } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  let fi = 0; const lm = {};
  for (let k = 48; k < n - 78; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], lo = kl[k][3], c = kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d18Start && ts <= d18End)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const mTs = ts - HOUR, pM = px.get(mTs) || c;
    const o0 = +oi[mTs], o4 = +oi[mTs - 4 * HOUR], o24 = +oi[mTs - DAY];
    const dOi = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;
    const do24 = dOi(o0, o24, pM, px.get(mTs - DAY)), do4 = dOi(o0, o4, pM, px.get(mTs - 4 * HOUR));
    const r0 = +rt[mTs] || 0, r24 = +rt[mTs - DAY] || 0, dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN;
    const w0 = +wh[mTs] || 0, w24 = +wh[mTs - DAY] || 0, dw24 = w0 > 0 && w24 > 0 ? w0 - w24 : NaN;
    const p24 = px.get(ts - DAY), ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const p4 = px.get(ts - 4 * HOUR), ch4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
    const qv = qvP[k + 1] - qvP[k + 1 - 24], fv = fl18(ts), gv = gr18(ts);
    const bn = btc18.get(ts) || 0, b4 = btc18.get(ts - 4 * HOUR) || 0, btc4 = bn && b4 ? (bn - b4) / b4 * 100 : 0;
    // 24h VWAP-like zScore & ATR%
    let sumP = 0, sumP2 = 0, sumV = 0, atrS = 0;
    for (let j = k - 23; j <= k; j++) { const pj = kl[j][4], vj = Math.max(1, kl[j][6]); sumP += pj * vj; sumP2 += pj * pj * vj; sumV += vj; if (j >= k - 13) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4])); }
    const vwap = sumP / sumV, vstd = Math.max(1e-9, Math.sqrt(Math.max(0, sumP2 / sumV - vwap * vwap)));
    const z = (c - vwap) / vstd, atrPct = (atrS / 14) / c * 100;
    const slEstPct = atrPct * 3.0; // proxy for 2.8x ATR SL!
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
    const shortCover = Number.isFinite(do4) && do4 < -2 && ch4 > 0;
    const baseSS = z < 0 && c < o && ch4 < 0 && qv >= 5e6;

    // Cube sample every 12h (liquid >= $10M)
    if (k % 12 === 0 && qv >= 10e6 && r0 > 0 && Number.isFinite(dr24) && Number.isFinite(do24) && Number.isFinite(ch24)) {
      const ex = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25);
      if (ex) cubeS.push({ sym, half: half18(ts), r: ex.r, z, ch24, do24, do4, r0, dr24, w0, dw24, fr, gv, fv, btc4, shortCover, slEstPct });
    }

    // ABLATION: base STRONG_SHORT proxy -> each fix!
    if (baseSS) {
      const e8 = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 8, Math.min(0.35, Math.max(0.03, slEstPct / 100)), Math.min(0.5, Math.max(0.06, slEstPct * 2 / 100)), { tp1Be: true });
      const e36 = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25);
      if (e8 && e36) {
        addB('0_BASE_SS_8h_BE', sym, ts, e8.r, lm);
        addB('0b_BASE_SS_INV_LONG_8h', sym, ts, runEx(kl, fl, k + 1, eb[0], eb[1], 1, 8, 0.12, 0.25)?.r ?? NaN, lm);
        if (fr >= 1) addB('1_BASE+fr>=1bp (8h)', sym, ts, e8.r, lm);
        if (fr >= 1 && slEstPct <= 12) addB('2_+sl<=12% (8h)', sym, ts, e8.r, lm);
        if (fr >= 1 && slEstPct <= 12 && !shortCover) addB('3_+noShortCover (8h)', sym, ts, e8.r, lm);
        if (fr >= 1 && slEstPct <= 12 && !shortCover && gv >= 25) addB('4_+greenBr>=25 (8h)', sym, ts, e8.r, lm);
        if (fr >= 1 && slEstPct <= 12 && !shortCover && gv >= 25) addB('4b_same (36h SL12/TP25)', sym, ts, e36.r, lm);
        if (fr >= 1 && slEstPct <= 12 && !shortCover && gv >= 25 && do24 >= 8) addB('5_+dOi24>=8 (36h)', sym, ts, e36.r, lm);
        if (fr >= 1 && slEstPct <= 12 && !shortCover && gv >= 25 && r0 >= 60) addB('6_+rt0>=60 (36h)', sym, ts, e36.r, lm);
        if (fr >= 1 && slEstPct <= 12 && !shortCover && gv >= 25 && dr24 < 0) addB('7_+dRet24<0 (36h)', sym, ts, e36.r, lm);
        if (fr >= 1 && slEstPct <= 12 && !shortCover && gv >= 25 && r0 >= 60 && dr24 < 0 && do24 >= 8) addB('8_FULL_V2_SS (36h)', sym, ts, e36.r, lm);
        if (fr >= 1 && slEstPct <= 12 && !shortCover && gv >= 25 && r0 >= 60 && dr24 < 0 && do24 >= 8 && dw24 < 0) addB('9_+dWh24<0 (36h)', sym, ts, e36.r, lm);
        if (fr >= 1 && slEstPct <= 12 && !shortCover && gv >= 25 && r0 >= 60 && dr24 < 0 && do24 >= 8 && w0 > 0 && w0 < 1.0) addB('10_+whale0<1.0 (36h)', sym, ts, e36.r, lm);
        if (fr >= 1 && slEstPct <= 12 && !shortCover && gv >= 25 && r0 >= 60 && dr24 < 0 && do24 >= 8) {
          addB('8b_FULL_V2 (8h BE)', sym, ts, e8.r, lm);
          addB('8c_FULL_V2 (24h SL12/25)', sym, ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 24, 0.12, 0.25)?.r ?? 0, lm);
          addB('8d_FULL_V2 (48h SL12/25)', sym, ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 48, 0.12, 0.25)?.r ?? 0, lm);
          addB('8e_FULL_V2 (72h SL15/30)', sym, ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 72, 0.15, 0.30)?.r ?? 0, lm);
        }
      }
    }
    // Check z-score buckets WITH fr>=1 & gv>=25 & qv>=15M (no belowVwap bias!)
    if (fr >= 1 && gv >= 25 && qv >= 15e6 && do24 >= 8 && r0 >= 60 && dr24 < 0) {
      const e36 = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25);
      if (e36) {
        if (z < -1) addB('Z_PD z < -1', sym, ts, e36.r, lm);
        else if (z < 0) addB('Z_PD -1 <= z < 0', sym, ts, e36.r, lm);
        else if (z < 1) addB('Z_PD 0 <= z < 1', sym, ts, e36.r, lm);
        else addB('Z_PD z >= 1', sym, ts, e36.r, lm);
        if (ch24 <= -5) addB('PD_REF (ch<=-5, 36h)', sym, ts, e36.r, lm);
        if (ch24 <= -5) addB('PD_REF_48h', sym, ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 48, 0.12, 0.25)?.r ?? 0, lm);
        if (ch24 <= -5) addB('PD_REF_72h', sym, ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 72, 0.12, 0.25)?.r ?? 0, lm);
        if (ch24 <= -5 && dw24 < 0) addB('PD+dWh24<0', sym, ts, e36.r, lm);
        if (ch24 <= -5 && w0 > 0 && w0 < 1.0) addB('PD+whale0<1.0', sym, ts, e36.r, lm);
        if (ch24 <= -5 && slEstPct <= 12) addB('PD+sl<=12%', sym, ts, e36.r, lm);
        if (ch24 <= -5 && fr >= 2) addB('PD+fr>=2bp', sym, ts, e36.r, lm);
      }
    }
    // Also test DISTRIBUTION SHORT (z >= 1, red candle, fr>=1, no crash flush!)
    if (z >= 1 && c < o && fr >= 1 && gv >= 40 && qv >= 15e6 && slEstPct <= 12) {
      const e36 = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25);
      if (e36) {
        addB('DIST_S (z>=1,red,fr>=1)', sym, ts, e36.r, lm);
        if (do24 >= 8 && r0 >= 60) addB('DIST_S +do>=8&rt>=60', sym, ts, e36.r, lm);
        if (do24 >= 8 && r0 >= 60 && dr24 < 0) addB('DIST_S +dRet24<0', sym, ts, e36.r, lm);
        if (dw24 <= -0.05 && do24 >= 5) addB('DIST_S +dWh<=-.05', sym, ts, e36.r, lm);
      }
    }
  }
}

console.log('\n=== PART 1A: STRONG_SHORT V2 ABLATION (18M 185c, k=48, 0.40%RT+2%SL) ===');
for (const k of Object.keys(B).sort()) fmt18(k, B[k].filter((x) => Number.isFinite(x.r)));

// 2D SHORT interaction cube
const bins = {
  z: [['<-1', (x) => x.z < -1], ['-1..0', (x) => x.z >= -1 && x.z < 0], ['0..1', (x) => x.z >= 0 && x.z < 1], ['>=1', (x) => x.z >= 1]],
  ch24: [['<=-8', (x) => x.ch24 <= -8], ['-8..0', (x) => x.ch24 > -8 && x.ch24 <= 0], ['0..10', (x) => x.ch24 > 0 && x.ch24 <= 10], ['>10', (x) => x.ch24 > 10]],
  do24: [['<-5', (x) => x.do24 < -5], ['-5..8', (x) => x.do24 >= -5 && x.do24 < 8], ['>=8', (x) => x.do24 >= 8]],
  r0: [['<=45', (x) => x.r0 <= 45], ['45..60', (x) => x.r0 > 45 && x.r0 <= 60], ['>=60', (x) => x.r0 >= 60]],
  dr24: [['<-2', (x) => x.dr24 < -2], ['-2..0', (x) => x.dr24 >= -2 && x.dr24 < 0], ['>=0', (x) => x.dr24 >= 0]],
  dw24: [['<-.05', (x) => x.dw24 < -0.05], ['-.05..05', (x) => x.dw24 >= -0.05 && x.dw24 <= 0.05], ['>.05', (x) => x.dw24 > 0.05]],
  fr: [['<0', (x) => x.fr < 0], ['0..1.5', (x) => x.fr >= 0 && x.fr < 1.5], ['>=1.5', (x) => x.fr >= 1.5]],
  gv: [['<25', (x) => x.gv < 25], ['25..50', (x) => x.gv >= 25 && x.gv < 50], ['>=50', (x) => x.gv >= 50]],
};
const PAIRS = [['do24', 'dr24'], ['r0', 'dr24'], ['fr', 'z'], ['dw24', 'dr24'], ['gv', 'ch24'], ['r0', 'fr'], ['ch24', 'do24'], ['gv', 'do24'], ['r0', 'do24']];
const hits = [];
for (const [a, b] of PAIRS) for (const [na, fa] of bins[a]) for (const [nb, fb] of bins[b]) {
  const sub = cubeS.filter((x) => fa(x) && fb(x)); if (sub.length < 60) continue;
  const rs = sub.map((x) => x.r), m = mean(rs), t = tStat(rs);
  const g3 = ['H2_25', 'H1_26', 'H2_26'].filter((h) => { const s = sub.filter((x) => x.half === h); return s.length >= 10 && mean(s.map((x) => x.r)) > 0; }).length;
  if (g3 === 3 && m >= 1.0 && t >= 1.8) hits.push({ label: `SHORT ${a}:${na} & ${b}:${nb}`, n: sub.length, wr: rs.filter((r) => r > 0).length / rs.length * 100, m, t });
}
console.log(`\n=== PART 1B: 2D SHORT CUBE (${cubeS.length} snaps, 3/3 half-years, mean>=1.0%, t>=1.8) ===`);
for (const h of hits.sort((x, y) => y.m - x.m).slice(0, 15)) console.log(`  ${h.label.padEnd(40)} | n=${String(h.n).padStart(5)} WR:${h.wr.toFixed(1)}% avg:+${h.m.toFixed(2)}% t=${h.t.toFixed(2)}`);

// ============================================================
// PART 2: 6Y 695c OHLC+FUNDING STRONG_SHORT V2 VERIFICATION
// ============================================================
console.log('\n=== PART 2: 6Y 695c STRONG_SHORT V2 (OHLC+FUNDING, ZERO SURVIVORSHIP) ===');
const unseenSet = new Set(); for (const f of await fs.readdir(UNSEEN_KL)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) unseenSet.add(s); }
const uSet = new Set(['BTCUSDT', ...unseenSet]);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();
async function load6(sym) {
  const mp = new Map();
  const [a, u, ...vs] = await Promise.all([readJson(path.join(A1H, `${sym}.json`)), unseenSet.has(sym) ? readJson(path.join(UNSEEN_KL, `${sym}.json`)) : null, ...VAULTS.map(([v]) => readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)))]);
  for (const ar of [a, u]) if (Array.isArray(ar)) for (const r of ar) { const ts = +r[0], c = +r[4]; if (ts >= s6Start - 48 * HOUR && ts <= s6End + 100 * HOUR && c > 0) { const v = +r[5] || 0, qv = +r[7] || +r[6] || v * c; mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]); } }
  for (const k of vs) if (Array.isArray(k)) for (const r of k) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4]; if (ts < s6Start - 48 * HOUR || ts > s6End + 100 * HOUR || !(c > 0)) continue; const v = +r[5] || 0, qv = +r[6] || v * c; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; } }
  return [...mp.values()].sort((x, y) => x[0] - y[0]);
}
const totArr = new Int16Array(TOTAL_H), grArr = new Int16Array(TOTAL_H);
for (let i = 0; i < uList.length; i += 35) await Promise.all(uList.slice(i, i + 35).map(async (sym) => {
  if (sym === 'BTCUSDT') return; const kl = await load6(sym); if (kl.length < 300) return;
  const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
  for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if (p[j] > p[j - 24]) grArr[j]++; }
}));
const S6 = {};
const p6add = (id, ts, r, un, lm) => { if (ts - (lm[id] || 0) < 24 * HOUR) return; lm[id] = ts; (S6[id] ||= []).push({ ts, r, un }); };
for (let i = 0; i < uList.length; i += 35) await Promise.all(uList.slice(i, i + 35).map(async (sym) => {
  if (sym === 'BTCUSDT') return; const kl = await load6(sym); if (kl.length < 300) return;
  const fl = parseFund((await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`))));
  const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]);
  const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + kl[k][5];
  let fi = 0; const lm = {}, un = unseenSet.has(sym);
  for (let k = 48; k < kl.length - 76; k++) {
    const ts = kl[k][0], o = kl[k][1], c = kl[k][4];
    if (ts < s6Start || ts > s6End || !(c > 0 && o > 0) || c >= o) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const qv = qvP[k + 1] - qvP[k + 1 - 24]; if (qv < 15e6) continue;
    const p24 = pxM.get(ts - DAY), p4 = pxM.get(ts - 4 * HOUR); if (!(p24 > 0 && p4 > 0)) continue;
    const ch24 = (c - p24) / p24 * 100, ch4 = (c - p4) / p4 * 100;
    let sp = 0, sp2 = 0, sv = 0, as = 0;
    for (let j = k - 23; j <= k; j++) { const pj = kl[j][4], vj = Math.max(1, kl[j][5]); sp += pj * vj; sp2 += pj * pj * vj; sv += vj; if (j >= k - 13) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4])); }
    const vw = sp / sv, z = (c - vw) / Math.max(1e-9, Math.sqrt(Math.max(0, sp2 / sv - vw * vw)));
    const atrPct = (as / 14) / c * 100;
    const bi = hIdx(ts), gv = totArr[bi] > 0 ? grArr[bi] / totArr[bi] * 100 : 50;
    const vx = getVix(ts);
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
    if (z < 0 && ch4 < 0) {
      if (fr < 0) p6add('6Y_DUMP_S fr<0 (36h)', ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25)?.r ?? 0, un, lm);
      if (fr >= 1) p6add('6Y_DUMP_S fr>=1 (36h)', ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25)?.r ?? 0, un, lm);
      if (fr >= 1 && gv >= 25 && atrPct * 3 <= 12) p6add('6Y_DUMP_S fr1+gr25+sl12', ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25)?.r ?? 0, un, lm);
      if (fr >= 1 && gv >= 25 && ch24 <= -5) {
        p6add('6Y_PD_PRX fr1+gr25+ch-5', ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25)?.r ?? 0, un, lm);
        if (vx < 22) p6add('6Y_PD_PRX + VIX<22', ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25)?.r ?? 0, un, lm);
        if (fr >= 3) p6add('6Y_PD_PRX fr>=3', ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25)?.r ?? 0, un, lm);
        if (fr >= 5) p6add('6Y_PD_PRX fr>=5', ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25)?.r ?? 0, un, lm);
        p6add('6Y_PD_PRX INV_LONG 36h', ts, runEx(kl, fl, k + 1, eb[0], eb[1], 1, 36, 0.12, 0.25)?.r ?? 0, un, lm);
      }
      if (fr >= 3 && gv >= 50 && ch24 <= -5) p6add('6Y_PD_PRX fr3+gr50+ch-5', ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25)?.r ?? 0, un, lm);
      if (fr >= 1 && gv >= 25 && ch24 <= -5) p6add('6Y_PD_PRX 72h SL15/30', ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 72, 0.15, 0.30)?.r ?? 0, un, lm);
    }
    if (z >= 1.5 && fr >= 1 && gv >= 40 && ch24 >= 10 && atrPct * 3 <= 12) {
      p6add('6Y_DIST_S z1.5+fr1+ch10', ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25)?.r ?? 0, un, lm);
      if (fr >= 5) p6add('6Y_DIST_S z1.5+fr5+ch10', ts, runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25)?.r ?? 0, un, lm);
    }
  }
}));
for (const k of Object.keys(S6).sort()) {
  const a = S6[k], rs = a.map((x) => x.r);
  const h1 = a.filter((x) => x.ts < Date.UTC(2024, 0, 1)).map((x) => x.r);
  const h2 = a.filter((x) => x.ts >= Date.UTC(2024, 0, 1)).map((x) => x.r);
  const un = a.filter((x) => x.un).map((x) => x.r);
  console.log(`  ${k.padEnd(25)} | n=${String(a.length).padStart(5)} WR:${(rs.filter((r) => r > 0).length / Math.max(1, rs.length) * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} | H1:${h1.length}(${mean(h1).toFixed(2)}%) H2:${h2.length}(${mean(h2).toFixed(2)}%) UN:${un.length}(${mean(un).toFixed(2)}%)`);
}

// ============================================================
// PART 3: 5Y BLIND M5Y (2022-2024, whalePosLS + globalLS_ratio!)
// ============================================================
console.log('\n=== PART 3: 5Y BLIND M5Y (2022-2024, exact rows[i][1] whale & rows[i][3] retail!) ===');
const m5Files = (await fs.readdir(M5Y_DIR).catch(() => [])).filter((f) => f.endsWith('.json'));
const M5 = { pd_base: [], pd_gr25: [], pd_wh1: [], pd_dwhNeg: [], pd_fr3: [], pd_4d: [], dump_frNeg: [], dump_frPos: [] };
for (let i = 0; i < m5Files.length; i += 25) await Promise.all(m5Files.slice(i, i + 25).map(async (f) => {
  const sym = f.replace('.json', ''); if (sym === 'BTCUSDT' || isExcludedResMomSymbol(sym)) return;
  const rows = await readJson(path.join(M5Y_DIR, f)); if (!Array.isArray(rows) || rows.length < 10) return;
  const kl = await load6(sym); if (kl.length < 300) return;
  const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]);
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const klIdx = new Map(); for (let k = 0; k < kl.length; k++) klIdx.set(kl[k][0], k);
  let last = 0;
  for (let j = 1; j < rows.length; j++) {
    const dt = String(rows[j][0]), ts = Date.parse(dt.length === 10 ? `${dt}T00:00:00Z` : dt);
    if (!Number.isFinite(ts) || ts < Date.UTC(2022, 0, 1) || ts >= Date.UTC(2025, 0, 1) || ts - last < 2 * DAY) continue;
    const w0 = +rows[j][1], wP = +rows[j - 1][1], g0 = +rows[j][3], gP = +rows[j - 1][3], oi0 = +rows[j][4], oiP = +rows[j - 1][4];
    if (!(g0 > 0 && gP > 0 && oi0 > 0 && oiP > 0)) continue;
    const rt0 = (g0 / (1 + g0)) * 100, dr = rt0 - (gP / (1 + gP)) * 100;
    const dw = w0 > 0 && wP > 0 ? w0 - wP : NaN;
    const k = klIdx.get(Math.floor(ts / HOUR) * HOUR); if (k === undefined || k < 24 || k >= kl.length - 100) continue;
    const p24 = pxM.get(kl[k][0] - DAY), pP = pxM.get(Math.floor(Date.parse(String(rows[j - 1][0]).length === 10 ? `${rows[j - 1][0]}T00:00:00Z` : rows[j - 1][0]) / HOUR) * HOUR);
    if (!(p24 > 0 && pP > 0)) continue;
    const ch24 = (kl[k][4] - p24) / p24 * 100;
    const doC = ((oi0 / kl[k][4]) - (oiP / pP)) / (oiP / pP) * 100;
    let q = 0; while (q + 1 < fl.length && fl[q + 1].t <= kl[k][0]) q++;
    const fr = (fl.length && fl[q].t <= kl[k][0] ? fl[q].r : 0) * 10000;
    const bi = hIdx(kl[k][0]), gv = totArr[bi] > 0 ? grArr[bi] / totArr[bi] * 100 : 50;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
    const e36 = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25);
    const e96 = runEx(kl, fl, k + 1, eb[0], eb[1], -1, 96, 0.15, 0.30);
    if (!e36 || !e96) continue;
    if (ch24 <= -5 && fr < 0) M5.dump_frNeg.push(e36.r);
    if (ch24 <= -5 && fr >= 1) M5.dump_frPos.push(e36.r);
    if (ch24 <= -5 && doC >= 8 && rt0 >= 60 && dr < 0 && fr >= 1) {
      last = ts;
      M5.pd_base.push(e36.r);
      if (gv >= 25) M5.pd_gr25.push(e36.r);
      if (w0 > 0 && w0 < 1.0) M5.pd_wh1.push(e36.r);
      if (Number.isFinite(dw) && dw < 0) M5.pd_dwhNeg.push(e36.r);
      if (fr >= 3) M5.pd_fr3.push(e36.r);
      M5.pd_4d.push(e96.r);
    }
  }
}));
for (const [k, rs] of Object.entries(M5)) {
  console.log(`  ${k.padEnd(14)} | n=${String(rs.length).padStart(4)} WR:${(rs.filter((r) => r > 0).length / Math.max(1, rs.length) * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)}`);
}
console.log(`\nTotal phase194 runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
