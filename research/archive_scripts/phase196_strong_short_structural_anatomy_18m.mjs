/**
 * PHASE 196 — STRUCTURAL REDESIGN & MFE/MAE ANATOMY OF STRONG_SHORT (18M ONLY — HIGH TRADE COUNT!)
 *
 * NO filter-stacking! Tests 6 fundamentally DIFFERENT structural definitions (n=300..5,000+):
 *   A) STRUCT_BREAK_OI_UP   — 72h/7d breakdown WITH fresh OI rising (NOT SHORT_COVERING!)
 *   B) STRUCT_RANGE_REJECT  — Failed breakout above 72h/7d high (sell strength, NOT dumped weakness!)
 *   C) STRUCT_CROWD_UNWIND  — Broad crowded retail long unwinding (rt0>=55, dRet24<0, NO strict dump filter!)
 *   D) STRUCT_BTC_LAGGARD   — Relative weakness vs BTC (alt lags BTC while fr>=0, before flush!)
 *   E) STRUCT_WHALE_DIST    — Whale ratio falling (dWh24<0) while retail stays/buys (dRet24>0)!
 *   F) STRUCT_POST_PUMP_CHG — Multi-day pump stalling (chg7d>=+15%, chg24 rolling over, fr>=0)!
 *
 * PLUS: Full unconditional MFE / MAE / path curve at 1h, 4h, 8h, 12h, 24h, 36h, 48h, 72h
 *       so we see LITERALLY why altcoin shorts fail to hold — and compare NO-TP vs TP 6/10/15/25%!
 *       Also compares SHORT_COVERING (+25 bug in stateMachine.js!) vs OI_BUILDING!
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
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tStat = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0);
const half18 = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
const agg1h = (kl) => {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};

function runShort(kl, fl, eIdx, eTs, ePx, maxH, slF, tpF, { slSlip = 0.02, rtFee = 0.40 } = {}) {
  const sl = slF > 0 ? ePx * (1 + slF) : Infinity;
  const tp = tpF > 0 ? ePx * (1 - tpF) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0, mfe = 0, mae = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = cf * 100;
    const fav = (ePx - l) / ePx * 100, adv = (ePx - h) / ePx * 100;
    if (fav > mfe) mfe = fav; if (adv < mae) mae = adv;
    if (h >= sl) { const xp = Math.max(sl, o) * (1 + slSlip); return { r: Math.max(-100, (ePx - xp) / ePx * 100 + fAcc - rtFee), fAcc, pxR: (ePx - xp) / ePx * 100, mfe, mae, re: 'SL' }; }
    if (tp > 0 && l <= tp) return { r: tpF * 100 + fAcc - rtFee, fAcc, pxR: tpF * 100, mfe, mae, re: 'TP' };
    if (f + 1 === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
      const pxR = (ePx - c) / ePx * 100;
      return { r: Math.max(-100, pxR + cf * 100 - rtFee), fAcc: cf * 100, pxR, mfe, mae, re: 'TIME' };
    }
  }
  return null;
}

const t0 = Date.now();
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [], syms = [...sSet].sort();
let btcPx = new Map();
for (let i = 0; i < syms.length; i += 30) {
  const ch = await Promise.all(syms.slice(i, i + 30).map(async (sym) => {
    const klArr = [], oi = {}, rt = {}, wh = {};
    for (const [v, ms] of VAULTS) { const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]); if (Array.isArray(k)) klArr.push(...k); if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); if (m?.whale1h) Object.assign(wh, m.whale1h); }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map(); for (const r of kl) px.set(r[0], r[4]);
    return { sym, kl, oi, rt, wh, fl: parseFund(await readJson(path.join(FDIR, `${sym}.json`))), px };
  }));
  for (const c of ch) if (c) { loaded.push(c); if (c.sym === 'BTCUSDT') btcPx = c.px; }
}
console.log(`Loaded ${loaded.length} 18M coins in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

const B = {};
const pathStats = {}; // unconditional horizon returns (no SL/TP)
const add = (id, sym, ts, obj, lm, cd = 24 * HOUR) => {
  if (!obj || ts - (lm[id] || 0) < cd) return;
  lm[id] = ts; (B[id] ||= []).push({ sym, ts, half: half18(ts), ...obj });
};

for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, oi, rt, wh, fl, px } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  let fi = 0; const lm = {};
  for (let k = 168; k < n - 78; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], lo = kl[k][3], c = kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const qv = qvP[k + 1] - qvP[k + 1 - 24]; if (qv < 10e6) continue;
    const mTs = ts - HOUR, pM = px.get(mTs) || c;
    const o0 = +oi[mTs], o4 = +oi[mTs - 4 * HOUR], o24 = +oi[mTs - DAY];
    const dOi = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;
    const do24 = dOi(o0, o24, pM, px.get(mTs - DAY)), do4 = dOi(o0, o4, pM, px.get(mTs - 4 * HOUR));
    const r0 = +rt[mTs] || 0, r24 = +rt[mTs - DAY] || 0, dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN;
    const w0 = +wh[mTs] || 0, w24 = +wh[mTs - DAY] || 0, dw24 = w0 > 0 && w24 > 0 ? w0 - w24 : NaN;
    const p24 = px.get(ts - DAY), p7d = px.get(ts - 7 * DAY), p4 = px.get(ts - 4 * HOUR);
    const ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const ch7d = p7d > 0 ? (c - p7d) / p7d * 100 : NaN;
    const ch4 = p4 > 0 ? (c - p4) / p4 * 100 : NaN;
    const b0 = btcPx.get(ts) || 0, b24 = btcPx.get(ts - DAY) || 0, btc24 = b0 && b24 ? (b0 - b24) / b24 * 100 : NaN;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;

    // 72h & 7d high/low structure (chart history!)
    let hi72 = 0, lo72 = Infinity, hi7d = 0, lo7d = Infinity;
    for (let j = k - 168; j < k; j++) { const r = kl[j]; if (r[2] > hi7d) hi7d = r[2]; if (r[3] < lo7d) lo7d = r[3]; if (j >= k - 72) { if (r[2] > hi72) hi72 = r[2]; if (r[3] < lo72) lo72 = r[3]; } }
    const rng = Math.max(1e-12, h - lo), uW = (h - Math.max(o, c)) / rng;
    const failedHi72 = h > hi72 && c < hi72 && c < o;
    const failedHi7d = h > hi7d && c < hi7d && uW >= 0.35;
    const brokeLo72 = c < lo72 && c < o;
    const brokeLo7d = c < lo7d && c < o;
    const shortCover = Number.isFinite(do4) && do4 < -2 && ch4 > 0;

    // Measure unconditional path for baseline comparison
    const samp = (id) => {
      if (ts - (lm['P_' + id] || 0) < 24 * HOUR) return;
      lm['P_' + id] = ts;
      const ePx = eb[1], row = pathStats[id] ||= { n: 0, h: {} };
      row.n++;
      for (const hh of [1, 4, 8, 12, 24, 36, 48, 72]) {
        const br = kl[k + hh]; if (!br) continue;
        const r = (ePx - br[4]) / ePx * 100 - 0.40;
        (row.h[hh] ||= []).push(r);
      }
    };

    // Bug check: stateMachine.js rewards SHORT_COVERING (+25)! Compare directly vs OI building!
    if (shortCover) {
      add('BUG_SHORT_COVERING (36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      samp('SHORT_COVERING');
    }
    if (Number.isFinite(do4) && do4 >= 2 && ch4 < 0) {
      add('FIX_OI_BUILDING_DN (36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      samp('OI_BUILDING_DN');
    }

    // A) 72h & 7d structural breakdown (chart history!)
    if (brokeLo72) {
      add('A1_BRK_LO72 raw (36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      samp('A1_BRK_LO72');
      if (do24 >= 5) add('A2_BRK_LO72 + dOi24>=5', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      if (do24 >= 5 && fr >= 0) add('A3_BRK_LO72 + dOi>=5 + fr>=0', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
    }
    if (brokeLo7d) {
      add('A4_BRK_LO7D raw (36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      if (do24 >= 5 && fr >= 0) add('A5_BRK_LO7D + dOi>=5 + fr>=0', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
    }

    // B) Failed Breakout / Range-High Rejection (sell strength!)
    if (failedHi72) {
      add('B1_FAIL_HI72 raw (36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      samp('B1_FAIL_HI72');
      if (fr >= 0) add('B2_FAIL_HI72 + fr>=0', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      if (fr >= 0 && r0 >= 55) add('B3_FAIL_HI72 + fr>=0 + rt>=55', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
    }
    if (failedHi7d) {
      add('B4_FAIL_HI7D wick (36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      if (fr >= 1) add('B5_FAIL_HI7D wick + fr>=1', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
    }

    // C) Broad crowded-long unwind (HIGH TRADE COUNT, no ch24<=-5 filter!)
    if (r0 >= 55 && dr24 < 0 && fr >= 0) {
      add('C1_CROWD_UNWIND broad (36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      samp('C1_CROWD_UNWIND');
      if (do24 >= 3) add('C2_CROWD + dOi24>=3 (36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      if (do24 >= 3 && ch24 <= 0) add('C3_CROWD + dOi>=3 + ch24<=0', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      if (do24 >= 3 && ch24 <= 0) add('C3b_same (72h SL15/TP30)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 72, 0.15, 0.30), lm);
      if (do24 >= 3 && ch24 <= 0) add('C3c_same (SL8/TP10 fast!)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.08, 0.10), lm);
      if (do24 >= 3 && ch24 <= 0) add('C3d_same (SL12/TP8 highWR)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.08), lm);
      if (do24 >= 3 && ch24 <= 0) add('C3e_same (NO-TP 36h SL12)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0), lm);
      if (do24 >= 3 && ch24 <= 0) add('C3f_same (NO-SL 36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0, 0), lm);
    }

    // D) Relative Weakness vs BTC (lagging BEFORE the flush!)
    if (Number.isFinite(ch24) && Number.isFinite(btc24) && (ch24 - btc24) <= -5 && ch24 > -12 && fr >= 0) {
      add('D1_BTC_LAG_5 (36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      if (r0 >= 55 && dr24 < 0) add('D2_BTC_LAG_5 + rt>=55&dr<0', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
    }

    // E) Whale Distribution vs Retail Buying (classic smart money vs dumb money!)
    if (Number.isFinite(dw24) && dw24 <= -0.05 && Number.isFinite(dr24) && dr24 >= 1 && fr >= 0) {
      add('E1_WHALE_SELL_RET_BUY (36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      samp('E1_WHALE_SELL_RET_BUY');
      if (ch24 > 0) add('E2_WHALE_SELL + ch24>0', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
    }
    if (Number.isFinite(dw24) && dw24 <= -0.05 && Number.isFinite(dr24) && dr24 < 0 && fr >= 0) {
      add('E3_BOTH_WH+RET_SELL (36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
    }

    // F) Multi-day pump stalling (7d chart history!)
    if (ch7d >= 15 && ch4 < 0 && c < o && fr >= 0) {
      add('F1_PUMP7D_STALL (36h)', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      if (fr >= 2) add('F2_PUMP7D_STALL + fr>=2', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
      if (r0 >= 55 && dr24 < 0) add('F3_PUMP7D + rt>=55&dr<0', sym, ts, runShort(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25), lm);
    }
  }
}

console.log('\n=== PART 1: 6 STRUCTURAL SHORT ARCHITECTURES (18M, k=48, HIGH COUNT, 0.40%RT+2%SL) ===');
for (const k of Object.keys(B).sort()) {
  const a = B[k], rs = a.map((x) => x.r), w = rs.filter((r) => r > 0).length;
  const gw = rs.filter((r) => r > 0).reduce((s, r) => s + r, 0), gl = Math.abs(rs.filter((r) => r <= 0).reduce((s, r) => s + r, 0));
  const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => { const s = a.filter((x) => x.half === h); return `${h.slice(0, 2)}${h.slice(3)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`; }).join(' ');
  const g3 = ['H2_25', 'H1_26', 'H2_26'].filter((h) => { const s = a.filter((x) => x.half === h); return s.length > 0 && mean(s.map((x) => x.r)) > 0; }).length;
  const mfe = mean(a.map((x) => x.mfe)), mae = mean(a.map((x) => x.mae)), fA = mean(a.map((x) => x.fAcc));
  console.log(`  ${k.padEnd(30)} | n=${String(a.length).padStart(4)} WR:${(w / a.length * 100).toFixed(1)}% PF:${(gl ? gw / gl : 99).toFixed(2)} avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} [${g3}/3] MFE:+${mfe.toFixed(1)} MAE:${mae.toFixed(1)} fd:${fA.toFixed(2)} | ${hs}`);
}

console.log('\n=== PART 2: UNCONDITIONAL SHORT RETURN CURVE BY HOUR (NO SL/TP, -0.40% RT!) ===');
for (const [id, obj] of Object.entries(pathStats)) {
  const row = [1, 4, 8, 12, 24, 36, 48, 72].map((hh) => `${hh}h:${mean(obj.h[hh] || []).toFixed(2)}%`).join('  ');
  console.log(`  ${id.padEnd(22)} (n=${String(obj.n).padStart(4)}) | ${row}`);
}
console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
