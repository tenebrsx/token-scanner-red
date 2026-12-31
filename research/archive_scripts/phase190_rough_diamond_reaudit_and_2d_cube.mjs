/**
 * PHASE 190 — ROUGH-DIAMOND RE-AUDIT + 2D JOINT DATA-CUBE SCAN (NO PREMATURE KILLS!)
 *
 * Tests EVERY parked/killed rough diamond across:
 *   1) Hold/exit horizon (36/48/72/96h, M5/DC12)
 *   2) Structural conditioning (fl, btc4, dRet24, greenBr, VIX, fr)
 *   3) Joint 2-factor interactions (185c 18M: dOi24 x dRet24, rt0 x fr, dWh24 x dRet24,
 *      chg24 x dOi24, chg24 x fr, dOi24 x fr, wh0 x rt0 — searching for hidden monster corners!)
 *   4) 6Y 695c check on RD4 (N17_DEF_LONG) & RD6 (N3_OI_FLUSH proxy / chg24<=-10 & btc4<=-1)
 *
 * STRICT ANTI-MIRAGE GATES:
 *   - Every survivor MUST show: H2_25 / H1_26 / H2_26 (or H1/H2/UNSEEN_224 on 6Y)
 *   - Honest k=48 start, strict fl>entryTs, 0.40% RT + 2.0% SL overshoot
 *   - Nothing promoted without follow-up destruction test (phase191)!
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
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dk = (ts) => new Date(ts).toISOString().slice(0, 10);
const halfOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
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

const t0 = Date.now();
function runEx(coin, eIdx, eTs, ePx, dir, maxH, slF, tpF, { useM5 = false, deadH = 0 } = {}) {
  const { kl, oi, fl, px } = coin;
  const sl = dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF), tp = tpF > 0 ? (dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0, mfe = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = (dir > 0 ? -cf : cf) * 100, hr = f + 1;
    if (dir > 0 ? l <= sl : h >= sl) { const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? 0.98 : 1.02); return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - 0.40), exitTs: bts + HOUR }; }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) return { r: tpF * 100 + fAcc - 0.40, exitTs: bts + HOUR };
    const hiPct = (dir > 0 ? (h - ePx) : (ePx - l)) / ePx * 100; if (hiPct > mfe) mfe = hiPct;
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    if (useM5 && dir > 0 && hr >= 4 && curR < -5 && oi) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = px.get(mTs) || c, p4 = px.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - 0.40), exitTs: bts + HOUR };
    }
    if (deadH > 0 && hr === deadH && curR < -5 && mfe < 2) return { r: Math.max(-100, curR + fAcc - 0.40), exitTs: bts + HOUR };
    if (hr === maxH) { while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; } return { r: Math.max(-100, curR + (dir > 0 ? -cf : cf) * 100 - 0.40), exitTs: bts + HOUR }; }
  }
  return null;
}

const fmt = (nm, arr) => {
  if (!arr.length) return console.log(`  ${nm.padEnd(36)} | n=0`);
  const rs = arr.map((x) => x.r), w = rs.filter((r) => r > 0).length;
  const gw = rs.filter((r) => r > 0).reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((r) => r <= 0).reduce((a, b) => a + b, 0));
  const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => { const s = arr.filter((x) => x.half === h); return `${h.slice(0, 2)}${h.slice(3)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`; }).join(' ');
  const g3 = ['H2_25', 'H1_26', 'H2_26'].filter((h) => { const s = arr.filter((x) => x.half === h); return s.length > 0 && mean(s.map((x) => x.r)) > 0; }).length;
  console.log(`  ${nm.padEnd(36)} | n=${String(arr.length).padStart(3)} WR:${(w / arr.length * 100).toFixed(1)}% PF:${(gl ? gw / gl : 99).toFixed(2)} avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} [${g3}/3] | ${hs}`);
};

// ============================================================
// PART 1: 18M ROUGH-DIAMOND RE-AUDIT (RD1..RD6) + 2D CUBE SCAN!
// ============================================================
const agg1h = (kl) => {
  const mp = new Map();
  for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const loaded = [], cbs = new Map(), syms = [...sSet].sort();
for (let i = 0; i < syms.length; i += 25) {
  const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
    const klArr = [], oi = {}, rt = {}, wh = {};
    for (const [v, ms] of VAULTS) {
      const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]);
      if (Array.isArray(k)) klArr.push(...k);
      if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); if (m?.whale1h) Object.assign(wh, m.whale1h);
    }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map(); for (const r of kl) px.set(r[0], r[4]);
    return { sym, kl, oi, rt, wh, fl: parseFund(await readJson(path.join(FDIR, `${sym}.json`))), px };
  }));
  for (const c of ch) if (c) { loaded.push(c); cbs.set(c.sym, c); }
}
const btcM = cbs.get('BTCUSDT').px;
const fC = new Map(), tC = new Map(), gC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], ch = (kl[k][4] - kl[k - 24][4]) / kl[k - 24][4] * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (ch <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); if (ch > 0) gC.set(ts, (gC.get(ts) || 0) + 1); } }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const grAt = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50);
console.log(`Loaded ${loaded.length} 18M coins (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

// Buckets for rough diamonds
const B = {};
const push = (id, sym, ts, r, cd = 24 * HOUR, lastMap = null) => {
  if (lastMap && ts - (lastMap.get(id) || 0) < cd) return false;
  if (lastMap) lastMap.set(id, ts);
  (B[id] ||= []).push({ sym, ts, half: halfOf(ts), r });
  return true;
};

// Also build sparse 24h-stepped 2D data cube (non-overlapping daily snapshots per coin -> ~100k clean rows!)
const cube = []; // { sym, half, r48L, r48S, chg24, do24, rt0, dr24, fr, dw24, w0, fl_, gr_, btc4, qv24 }
for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, oi, rt, wh, fl, px } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  let fi = 0; const lm = new Map();
  const vixCache = new Map();
  const gv = (ts) => { const d = Math.floor(ts / DAY); if (!vixCache.has(d)) vixCache.set(d, getVix(ts)); return vixCache.get(d); };
  for (let k = 48; k < n - 100; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const mTs = ts - HOUR, pM = px.get(mTs) || c;
    const o0 = +oi[mTs], o6 = +oi[mTs - 6 * HOUR], o24 = +oi[mTs - DAY];
    const dOi = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;
    const do24 = dOi(o0, o24, pM, px.get(mTs - DAY)), do6 = dOi(o0, o6, pM, px.get(mTs - 6 * HOUR));
    const r0 = +rt[mTs] || 0, r24 = +rt[mTs - DAY] || 0, dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN;
    const w0 = +wh[mTs] || 0, w24 = +wh[mTs - DAY] || 0, dw24 = w0 > 0 && w24 > 0 ? w0 - w24 : NaN;
    const p24 = px.get(ts - DAY), ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const p4 = px.get(ts - 4 * HOUR), ch4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
    const qv = qvP[k + 1] - qvP[k + 1 - 24], rng = Math.max(1e-12, h - l), uW = (h - Math.max(o, c)) / rng;
    const fl_ = flAt(ts), gr_ = grAt(ts), bn = btcM.get(ts) || 0, b4 = btcM.get(ts - 4 * HOUR) || 0, btc4 = bn && b4 ? (bn - b4) / b4 * 100 : 0;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;

    // 2D cube sample every 12h for liquid coins w/ valid OI+retail
    if (k % 12 === 0 && qv >= 10e6 && r0 > 0 && Number.isFinite(dr24) && Number.isFinite(do24) && Number.isFinite(ch24)) {
      const eL = runEx(coin, k + 1, eb[0], eb[1], 1, 48, 0.16, 0.35, { useM5: true, deadH: 12 });
      const eS = runEx(coin, k + 1, eb[0], eb[1], -1, 36, 0.12, 0.25);
      if (eL && eS) cube.push({ sym, ts, half: halfOf(ts), rL: eL.r, rS: eS.r, ch24, do24, r0, dr24, fr, dw24, w0, fl_, gr_, btc4, qv });
    }

    // RD1: N2_PANIC_SQZ conditioned grid!
    if (ch24 <= -15 && fr <= -2 && dr24 < -2 && r0 > 0 && r0 <= 45 && qv >= 10e6) {
      const vx = gv(ts);
      const tryN2 = (id, cond, mh, dc = 0) => { if (cond && ts - (lm.get(id) || 0) >= 24 * HOUR) { const ex = runEx(coin, k + 1, eb[0], eb[1], 1, mh, 0.16, 0.35, { deadH: dc }); if (ex) push(id, sym, ts, ex.r, 24 * HOUR, lm); } };
      tryN2('RD1_N2_48_BASE', true, 48);
      tryN2('RD1_N2_72', true, 72);
      tryN2('RD1_N2_96', true, 96);
      tryN2('RD1_N2_72_fl20', fl_ >= 20, 72);
      tryN2('RD1_N2_72_fl30', fl_ >= 30, 72);
      tryN2('RD1_N2_72_btc4m1', btc4 <= -1, 72);
      tryN2('RD1_N2_72_vix22', vx < 22, 72);
      tryN2('RD1_N2_72_green', c > o, 72);
    }

    // RD2: N20_WHALE_FLIP_L conditioned grid!
    if (w0 >= 1.15 && dw24 >= 0.10 && dr24 <= -3 && r0 > 0 && r0 <= 45 && do6 >= 4 && qv >= 15e6) {
      const tryN20 = (id, cond, mh) => { if (cond && ts - (lm.get(id) || 0) >= 24 * HOUR) { const ex = runEx(coin, k + 1, eb[0], eb[1], 1, mh, 0.16, 0.35, { useM5: true, deadH: 12 }); if (ex) push(id, sym, ts, ex.r, 24 * HOUR, lm); } };
      tryN20('RD2_N20_48_BASE', true, 48);
      tryN20('RD2_N20_72', true, 72);
      tryN20('RD2_N20_72_fr0', fr <= 0, 72);
      tryN20('RD2_N20_72_frM2', fr <= -2, 72);
      tryN20('RD2_N20_72_chgPos', ch24 > 0, 72);
      tryN20('RD2_N20_72_chgNeg', ch24 <= 0, 72);
    }

    // RD3: N1_EARLY_SQZ (pre-breakout!) conditioned grid!
    if (fr <= -3 && (do6 >= 6 || do24 >= 8) && r0 > 0 && r0 <= 40 && dr24 < 0 && ch24 >= -5 && ch24 <= 3 && qv >= 10e6) {
      const tryN1 = (id, cond, mh) => { if (cond && ts - (lm.get(id) || 0) >= 24 * HOUR) { const ex = runEx(coin, k + 1, eb[0], eb[1], 1, mh, 0.16, 0.35, { useM5: true, deadH: 12 }); if (ex) push(id, sym, ts, ex.r, 24 * HOUR, lm); } };
      tryN1('RD3_N1_48_fr3', true, 48);
      tryN1('RD3_N1_72_fr3', true, 72);
      tryN1('RD3_N1_96_fr3', true, 96);
      tryN1('RD3_N1_72_fr6', fr <= -6, 72);
      tryN1('RD3_N1_72_vix22', gv(ts) < 22, 72);
    }

    // RD5: K-158 DEAD SHORTS REVIVED WITH dRet24<0 + greenBr>=25%!!
    if (r0 >= 55 && dr24 < 0 && gr_ >= 25 && qv >= 15e6) {
      const tryS = (id, cond, mh = 36, sl = 0.12, tp = 0.25) => { if (cond && ts - (lm.get(id) || 0) >= 24 * HOUR) { const ex = runEx(coin, k + 1, eb[0], eb[1], -1, mh, sl, tp); if (ex) push(id, sym, ts, ex.r, 24 * HOUR, lm); } };
      tryS('RD5_PARA_CROWD_S', ch24 >= 20 && r0 >= 60 && fr >= 1);
      tryS('RD5_PARA_CROWD_S48', ch24 >= 20 && r0 >= 60 && fr >= 1, 48, 0.15, 0.30);
      tryS('RD5_DEADCAT_REJ_S', ch24 >= -15 && ch24 <= -3 && ch4 >= 3 && uW >= 0.35 && c < o && r0 >= 60);
      tryS('RD5_POSFUND5_S', fr >= 5 && r0 >= 60);
      tryS('RD5_POSFUND10_S', fr >= 10 && r0 >= 60);
      tryS('RD5_BLOWOFF_OIDROP_S', ch24 >= 15 && do6 <= -5);
      tryS('RD5_UP_OI_BUILD_S', ch24 >= 5 && do24 >= 10 && r0 >= 60 && fr >= 1);
    }

    // RD6: N3_OI_FLUSH conditioned with fl / btc4 / 72h (like S3_WF!) + N10/N11!
    if (do24 <= -15 && ch24 <= -10 && c > o && qv >= 10e6) {
      const tryN3 = (id, cond, mh) => { if (cond && ts - (lm.get(id) || 0) >= 24 * HOUR) { const ex = runEx(coin, k + 1, eb[0], eb[1], 1, mh, 0.16, 0.35); if (ex) push(id, sym, ts, ex.r, 24 * HOUR, lm); } };
      tryN3('RD6_N3_48_BASE', fr <= -1, 48);
      tryN3('RD6_N3_72_btc4m1', btc4 <= -1, 72);
      tryN3('RD6_N3_72_fl25', fl_ >= 25, 72);
      tryN3('RD6_N3_72_dr0', dr24 < 0, 72);
      tryN3('RD6_N3_72_fl25_btc', fl_ >= 25 && btc4 <= -1, 72);
    }
    if ((do24 >= 10 || do6 >= 6) && r0 > 0 && r0 <= 40 && fr <= -2 && ch24 > 3 && qv >= 5e6 && qv < 15e6 && dr24 < 0) {
      if (ts - (lm.get('RD6_N10_UNI5M') || 0) >= 24 * HOUR) { const ex = runEx(coin, k + 1, eb[0], eb[1], 1, 48, 0.16, 0.35, { useM5: true, deadH: 12 }); if (ex) push('RD6_N10_UNI5M', sym, ts, ex.r, 24 * HOUR, lm); }
    }
    if (ch24 <= -20 && c > o && fl_ >= 25 && fl_ < 35 && ch4 <= -4 && btc4 <= -1) {
      if (ts - (lm.get('RD6_N11_WF_FL25') || 0) >= 24 * HOUR) { const ex = runEx(coin, k + 1, eb[0], eb[1], 1, 72, 0.18, 0.40); if (ex) push('RD6_N11_WF_FL25', sym, ts, ex.r, 24 * HOUR, lm); }
    }
  }
}

console.log('\n=== PART 1: ROUGH-DIAMOND RE-AUDIT (18M k=48, 0.40%RT+2%SL, H2_25/H1_26/H2_26!) ===');
for (const k of Object.keys(B).sort()) fmt(k, B[k]);

// PART 2: 2D JOINT DATA-CUBE SCAN (discover ANY hidden monster corner NOT in UNI/S3_WF/PD!)
console.log(`\n=== PART 2: 2D JOINT DATA-CUBE SCAN (${cube.length} 12h-spaced liquid snapshots!) ===`);
const bins = {
  do24: [['<-10', (x) => x.do24 < -10], ['-10..0', (x) => x.do24 >= -10 && x.do24 < 0], ['0..10', (x) => x.do24 >= 0 && x.do24 < 10], ['>=10', (x) => x.do24 >= 10]],
  dr24: [['<-3', (x) => x.dr24 < -3], ['-3..0', (x) => x.dr24 >= -3 && x.dr24 < 0], ['0..3', (x) => x.dr24 >= 0 && x.dr24 < 3], ['>=3', (x) => x.dr24 >= 3]],
  r0: [['<=40', (x) => x.r0 <= 40], ['40..55', (x) => x.r0 > 40 && x.r0 <= 55], ['55..65', (x) => x.r0 > 55 && x.r0 <= 65], ['>65', (x) => x.r0 > 65]],
  fr: [['<=-3', (x) => x.fr <= -3], ['-3..0', (x) => x.fr > -3 && x.fr <= 0], ['0..1.5', (x) => x.fr > 0 && x.fr <= 1.5], ['>1.5', (x) => x.fr > 1.5]],
  ch24: [['<=-10', (x) => x.ch24 <= -10], ['-10..0', (x) => x.ch24 > -10 && x.ch24 <= 0], ['0..10', (x) => x.ch24 > 0 && x.ch24 <= 10], ['>10', (x) => x.ch24 > 10]],
  dw24: [['<-0.1', (x) => x.dw24 < -0.1], ['-0.1..0', (x) => x.dw24 >= -0.1 && x.dw24 < 0], ['0..0.1', (x) => x.dw24 >= 0 && x.dw24 < 0.1], ['>=0.1', (x) => x.dw24 >= 0.1]],
};
const PAIRS = [['do24', 'dr24'], ['r0', 'fr'], ['dw24', 'dr24'], ['ch24', 'do24'], ['ch24', 'fr'], ['do24', 'fr'], ['ch24', 'dr24'], ['r0', 'ch24']];
const hitsL = [], hitsS = [];
for (const [a, b] of PAIRS) {
  for (const [na, fa] of bins[a]) for (const [nb, fb] of bins[b]) {
    const sub = cube.filter((x) => fa(x) && fb(x));
    if (sub.length < 80) continue;
    for (const [side, key, out] of [['LONG', 'rL', hitsL], ['SHORT', 'rS', hitsS]]) {
      const rs = sub.map((x) => x[key]), m = mean(rs), t = tStat(rs);
      const g3 = ['H2_25', 'H1_26', 'H2_26'].filter((h) => { const s = sub.filter((x) => x.half === h); return s.length >= 10 && mean(s.map((x) => x[key])) > 0; }).length;
      if (g3 === 3 && m >= 1.5 && t >= 2.0) out.push({ label: `${side} ${a}:${na} & ${b}:${nb}`, n: sub.length, wr: rs.filter((r) => r > 0).length / rs.length * 100, m, t });
    }
  }
}
console.log('  TOP 3/3-HALF-YEAR LONG CORNERS (mean>=1.5%, t>=2.0, n>=80):');
for (const h of hitsL.sort((x, y) => y.m - x.m).slice(0, 12)) console.log(`    ${h.label.padEnd(40)} | n=${String(h.n).padStart(5)} WR:${h.wr.toFixed(1)}% avg:+${h.m.toFixed(2)}% t=${h.t.toFixed(2)}`);
console.log('  TOP 3/3-HALF-YEAR SHORT CORNERS (mean>=1.5%, t>=2.0, n>=80):');
for (const h of hitsS.sort((x, y) => y.m - x.m).slice(0, 12)) console.log(`    ${h.label.padEnd(40)} | n=${String(h.n).padStart(5)} WR:${h.wr.toFixed(1)}% avg:+${h.m.toFixed(2)}% t=${h.t.toFixed(2)}`);

// PART 3: 6Y 695c CHECK ON RD4 (N17_DEF_LONG + VIX<22 + 72h!)
console.log('\n=== PART 3: 6Y 695c CHECK ON RD4 (N17_DEF_LONG W/ VIX<22 & 72h!) ===');
const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 120, hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H);
const unseenSet = new Set(); for (const f of await fs.readdir(UNSEEN_KL)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) unseenSet.add(s); }
const uSet = new Set(['BTCUSDT', ...unseenSet]);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();
async function load6(sym) {
  const mp = new Map();
  const [a, u, ...vs] = await Promise.all([readJson(path.join(A1H, `${sym}.json`)), unseenSet.has(sym) ? readJson(path.join(UNSEEN_KL, `${sym}.json`)) : null, ...VAULTS.map(([v]) => readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)))]);
  for (const ar of [a, u]) if (Array.isArray(ar)) for (const r of ar) { const ts = +r[0], c = +r[4]; if (ts >= s6Start - 48 * HOUR && ts <= s6End + 100 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c]); }
  for (const k of vs) if (Array.isArray(k)) for (const r of k) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4]; if (ts < s6Start - 48 * HOUR || ts > s6End + 100 * HOUR || !(c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; } }
  return [...mp.values()].sort((x, y) => x[0] - y[0]);
}
const btc = await load6('BTCUSDT'), bc = new Float32Array(TOTAL_H); for (const r of btc) { const i = hIdx(r[0]); if (i >= 0 && i < TOTAL_H) bc[i] = r[4]; }
for (let i = 0; i < uList.length; i += 25) await Promise.all(uList.slice(i, i + 25).map(async (sym) => { if (sym === 'BTCUSDT') return; const kl = await load6(sym); if (kl.length < 300) return; const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; } for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; } }));
const rd4 = { all48: [], vix22_48: [], vix22_72: [], vix22_frPos: [], vix22_frNeg: [] };
for (let i = 0; i < uList.length; i += 25) await Promise.all(uList.slice(i, i + 25).map(async (sym) => {
  if (sym === 'BTCUSDT') return; const kl = await load6(sym); if (kl.length < 300) return;
  const fl = parseFund((await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`))));
  const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]); let fi = 0, last = 0; const un = unseenSet.has(sym);
  for (let k = 24; k < kl.length - 78; k++) {
    const ts = kl[k][0], o = kl[k][1], c = kl[k][4]; if (ts < s6Start || ts > s6End || !(c > 0 && o > 0) || c <= o || ts - last < 24 * HOUR) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    const bi = hIdx(ts), fv = totArr[bi] > 0 ? flArr[bi] / totArr[bi] * 100 : 0;
    const b4 = bi >= 4 && bc[bi] > 0 && bc[bi - 4] > 0 ? (bc[bi] - bc[bi - 4]) / bc[bi - 4] * 100 : 0;
    const p24 = pxM.get(ts - DAY); if (!(p24 > 0) || fv < 35 || b4 > -1 || (c - p24) / p24 < 0.08) continue;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
    const e48 = runEx({ kl, oi: null, fl, px: pxM }, k + 1, eb[0], eb[1], 1, 48, 0.16, 0.35);
    const e72 = runEx({ kl, oi: null, fl, px: pxM }, k + 1, eb[0], eb[1], 1, 72, 0.16, 0.35);
    if (e48 && e72) {
      last = ts; const vx = getVix(ts);
      rd4.all48.push({ ts, r: e48.r, un });
      if (vx < 22) {
        rd4.vix22_48.push({ ts, r: e48.r, un }); rd4.vix22_72.push({ ts, r: e72.r, un });
        (fr >= 0 ? rd4.vix22_frPos : rd4.vix22_frNeg).push({ ts, r: e72.r, un });
      }
    }
  }
}));
for (const [k, a] of Object.entries(rd4)) {
  const rs = a.map((x) => x.r), h1 = a.filter((x) => x.ts < Date.UTC(2024, 0, 1)).map((x) => x.r), h2 = a.filter((x) => x.ts >= Date.UTC(2024, 0, 1)).map((x) => x.r), un = a.filter((x) => x.un).map((x) => x.r);
  console.log(`  RD4_${k.padEnd(13)} | n=${String(a.length).padStart(4)} WR:${(rs.filter((r) => r > 0).length / Math.max(1, rs.length) * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} | H1:${h1.length}(${mean(h1).toFixed(1)}%) H2:${h2.length}(${mean(h2).toFixed(1)}%) UN:${un.length}(${mean(un).toFixed(1)}%)`);
}
console.log(`\nTotal phase190 runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
