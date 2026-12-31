/**
 * PHASE 188 — OUTSIDE-THE-BOX 18M MICROSTRUCTURE, OI COIL, SETTLEMENT & EXIT LAB (k=48 honest!)
 *   H10: UNI_dR0 tie-break ranker, frDelta24, 15m micro (f15Clv/Cvd/Up), wh0/dWh24/wrDiv, distFundH, chg24 caps
 *   H11: N16_VOL_COMPRESSION_COIL_L (quiet coiled spring before breakout!)
 *   H12: N19_CROWDING_VELOCITY_L (frDelta24 <= -5bp shock!)
 *   H13: N20_WHALE_FLIP_L (wh0 >= 1.15 & dWh24 >= 0.10 & dRet24 <= -3)
 *   H14: PD_dR0 (greenBr>=25%) + 15m micro / chg4 / frDelta24 / 48h hold check
 *   H15: Re-entry after SL penalty (72h/7d) + exact correlation matrix (UNI, S3_WF, PD)
 *   H16: UNI 48h/60h/72h TP35/TP40 + DEADCUT 12h!
 *   H17: DEADCUT 12h & M5 specifically on S3_WF and PD(greenBr>=25%)!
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
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const halfOf = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
let seed = 188188; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function agg1hMicro(kl15) {
  const mp = new Map(), byH = new Map();
  for (const r of kl15) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c;
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
    (byH.get(hk) || byH.set(hk, []).get(hk)).push([ts, o, h, lo, c, qv]);
  }
  const micro = new Map();
  for (const [hk, arr] of byH) {
    arr.sort((a, b) => a[0] - b[0]);
    const last = arr.at(-1);
    const lClv = (2 * last[4] - last[2] - last[3]) / Math.max(1e-12, last[2] - last[3]);
    let cn = 0, qs = 0, up = 0;
    for (const b of arr) { cn += ((2 * b[4] - b[2] - b[3]) / Math.max(1e-12, b[2] - b[3])) * b[5]; qs += b[5]; if (b[4] > b[1]) up++; }
    micro.set(hk, { lClv, cvd1h: qs > 0 ? cn / qs : 0, upBars: up / arr.length });
  }
  return { kl: [...mp.values()].sort((a, b) => a[0] - b[0]), micro };
}

const t0 = Date.now();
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
    const { kl, micro } = agg1hMicro(klArr);
    const px = new Map(), br = new Map(); for (const r of kl) { px.set(r[0], r[4]); br.set(r[0], r); }
    return { sym, kl, micro, oi, rt, wh, fl: parseFund(await readJson(path.join(FDIR, `${sym}.json`))), px, br };
  }));
  for (const c of ch) if (c) { loaded.push(c); cbs.set(c.sym, c); }
}
const btcM = cbs.get('BTCUSDT').px;
const fC = new Map(), tC = new Map(), gC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], ch = (kl[k][4] - kl[k - 24][4]) / kl[k - 24][4] * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (ch <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); if (ch > 0) gC.set(ts, (gC.get(ts) || 0) + 1); } }
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const grAt = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50);
console.log(`Loaded ${loaded.length} coins w/ whale1h + 15m micro (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

function runEx(coin, eIdx, eTs, ePx, dir, maxH, slF, tpF, { useM5 = false, deadH = 0, deadMaxMfe = 2, deadMinLoss = -5 } = {}) {
  const { kl, oi, fl, px } = coin;
  const sl = dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF), tp = tpF > 0 ? (dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0, mfe = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = (dir > 0 ? -cf : cf) * 100, hr = f + 1;
    if (dir > 0 ? l <= sl : h >= sl) { const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? 0.98 : 1.02); return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - 0.40), exitTs: bts + HOUR, re: 'SL' }; }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) return { r: tpF * 100 + fAcc - 0.40, exitTs: bts + HOUR, re: 'TP' };
    const hiPct = (dir > 0 ? (h - ePx) : (ePx - l)) / ePx * 100; if (hiPct > mfe) mfe = hiPct;
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    if (useM5 && dir > 0 && hr >= 4 && curR < -5 && oi) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = px.get(mTs) || c, p4 = px.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - 0.40), exitTs: bts + HOUR, re: 'M5' };
    }
    if (deadH > 0 && hr === deadH && curR < deadMinLoss && mfe < deadMaxMfe) return { r: Math.max(-100, curR + fAcc - 0.40), exitTs: bts + HOUR, re: 'DEAD' };
    if (hr === maxH) { while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; } return { r: Math.max(-100, curR + (dir > 0 ? -cf : cf) * 100 - 0.40), exitTs: bts + HOUR, re: 'TIME' }; }
  }
  return null;
}

// Precompute ATR% array per coin for coiled-spring N16!
const featsByCoin = [];
const n16 = [], n19 = [], n20 = [];
for (const coin of loaded) {
  if (coin.sym === 'BTCUSDT') continue;
  const { sym, kl, micro, oi, rt, wh, fl, px } = coin, n = kl.length;
  const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
  const atrArr = new Float32Array(n);
  for (let k = 14; k < n; k++) {
    let s = 0; for (let j = k - 13; j <= k; j++) s += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
    atrArr[k] = (s / 14) / Math.max(1e-12, kl[k][4]) * 100;
  }
  let fi = 0, l16 = 0, l19 = 0, l20 = 0;
  const rows = [];
  for (let k = 48; k < n - 80; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
    if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    let f24i = fi; while (f24i > 0 && fl[f24i].t > ts - DAY) f24i--;
    const fr24 = (fl.length && fl[f24i].t <= ts - DAY ? fl[f24i].r : 0) * 10000;
    const frDelta24 = fr - fr24;
    const mTs = ts - HOUR, pM = px.get(mTs) || c;
    const o0 = +oi[mTs], o4 = +oi[mTs - 4 * HOUR], o6 = +oi[mTs - 6 * HOUR], o24 = +oi[mTs - DAY];
    const dOi = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;
    const do24 = dOi(o0, o24, pM, px.get(mTs - DAY)), do6 = dOi(o0, o6, pM, px.get(mTs - 6 * HOUR)), do4 = dOi(o0, o4, pM, px.get(mTs - 4 * HOUR));
    const r0 = +rt[mTs] || 0, r1 = +rt[mTs - HOUR] || 0, r24 = +rt[mTs - DAY] || 0;
    const dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN, dr1 = r0 > 0 && r1 > 0 ? r0 - r1 : NaN;
    const w0 = +wh[mTs] || 0, w24 = +wh[mTs - DAY] || 0, dw24 = w0 > 0 && w24 > 0 ? w0 - w24 : NaN;
    const p24 = px.get(ts - DAY), ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
    const p4 = px.get(ts - 4 * HOUR), ch4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
    const qv = qvP[k + 1] - qvP[k + 1 - 24];
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;

    // N16: Coiled spring (ATR in bottom 35% of 7d!)
    if (k >= 170 && do24 >= 10 && r0 > 0 && r0 <= 40 && dr24 < 0 && fr <= -1 && ch24 >= -5 && ch24 <= 8 && qv >= 10e6 && ts - l16 >= 24 * HOUR) {
      let loA = Infinity, hiA = 0; for (let j = k - 167; j <= k; j++) { if (atrArr[j] < loA) loA = atrArr[j]; if (atrArr[j] > hiA) hiA = atrArr[j]; }
      if (hiA > loA && (atrArr[k] - loA) / (hiA - loA) <= 0.35) {
        const ex = runEx(coin, k + 1, eb[0], eb[1], 1, 48, 0.12, 0.30, { useM5: true });
        if (ex) { l16 = ts; n16.push({ ts, half: halfOf(ts), r: ex.r }); }
      }
    }
    // N19: Funding crowding shock (frDelta24 <= -5bp!)
    if (frDelta24 <= -5 && dr24 <= -3 && r0 > 0 && r0 <= 45 && ch24 > -5 && qv >= 15e6 && ts - l19 >= 24 * HOUR) {
      const ex = runEx(coin, k + 1, eb[0], eb[1], 1, 48, 0.16, 0.35, { useM5: true, deadH: 12 });
      if (ex) { l19 = ts; n19.push({ ts, half: halfOf(ts), r: ex.r }); }
    }
    // N20: Whale flip long (wh0>=1.15 & dWh24>=0.10 & dRet24<=-3)
    if (w0 >= 1.15 && dw24 >= 0.10 && dr24 <= -3 && r0 > 0 && r0 <= 45 && do6 >= 4 && qv >= 15e6 && ts - l20 >= 24 * HOUR) {
      const ex = runEx(coin, k + 1, eb[0], eb[1], 1, 48, 0.16, 0.35, { useM5: true });
      if (ex) { l20 = ts; n20.push({ ts, half: halfOf(ts), r: ex.r }); }
    }

    // Store candidate bars for fast UNI / S3_WF / PD checks!
    const isU = (do24 >= 10 || do6 >= 6) && r0 > 0 && r0 <= 40 && fr <= -2 && ch24 > 3 && qv >= 15e6 && dr24 < 0;
    const fl_ = flAt(ts), bn = btcM.get(ts) || 0, b4 = btcM.get(ts - 4 * HOUR) || 0, btc4 = bn && b4 ? (bn - b4) / b4 * 100 : 0;
    const isS3 = ch24 <= -20 && c > o && fl_ >= 35 && ch4 <= -4 && btc4 <= -1;
    const gr_ = grAt(ts);
    const isPD = ch24 <= -5 && do24 >= 8 && r0 >= 60 && fr >= 1 && qv >= 15e6 && dr24 < 0 && gr_ >= 25;
    if (isU || isS3 || isPD) {
      const mc = micro.get(ts) || { lClv: 0, cvd1h: 0, upBars: 0.5 };
      const distFundH = (8 - (Math.floor((ts % DAY) / HOUR) % 8)) % 8;
      rows.push({ isU, isS3, isPD, k, ts, entryTs: eb[0], ePx: eb[1], fr, frDelta24, do24, do6, do4, r0, dr24, dr1, w0, dw24, ch24, ch4, qv, fl_, gr_, btc4, atr: Math.max(0.005, atrArr[k] / 100), distFundH, mc });
    }
  }
  featsByCoin.push({ coin, rows });
}

const pSig = (nm, arr) => {
  const rs = arr.map((x) => x.r), w = rs.filter((r) => r > 0).length;
  const gw = rs.filter((r) => r > 0).reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((r) => r <= 0).reduce((a, b) => a + b, 0));
  const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => { const s = arr.filter((x) => x.half === h); return `${h.slice(0, 2)}${h.slice(3)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`; }).join(' ');
  console.log(`  ${nm.padEnd(20)} | n=${String(arr.length).padStart(3)} WR:${(arr.length ? w / arr.length * 100 : 0).toFixed(1)}% PF:${(gl ? gw / gl : 0).toFixed(2)} avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% | ${hs}`);
};
console.log('\n--- H11–H13: NEW 18M SIGNALS (N16, N19, N20) ---');
pSig('N16_VOL_COIL_L', n16);
pSig('N19_FR_DELTA5_L', n19);
pSig('N20_WHALE_FLIP_L', n20);

function gatherFast(kind, pred, dir, maxH, slFn, tpFn, exOpts = {}) {
  const out = [];
  for (const { coin, rows } of featsByCoin) {
    let last = 0;
    for (const r of rows) {
      if (!r[kind] || !pred(r) || r.ts - last < 24 * HOUR) continue;
      const slF = slFn(r), tpF = tpFn(r);
      const ex = runEx(coin, r.k + 1, r.entryTs, r.ePx, dir, maxH, slF, tpF, exOpts);
      if (ex) { last = r.ts; out.push({ ...r, sym: coin.sym, src: kind.slice(2), dir, slF, ex }); }
    }
  }
  return out;
}
function sim18(evs, { rankFn = null, sf = 0.08, s3Scale = 0.65, dropSlReentryMs = 0 } = {}) {
  const s = new Set(), list = [];
  for (const e of [...evs].sort((a, b) => a.entryTs - b.entryTs)) { const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!s.has(k)) { s.add(k); list.push(e); } }
  const byTs = new Map(); for (const e of list) { const a = byTs.get(e.entryTs) || []; a.push(e); byTs.set(e.entryTs, a); }
  const open = new Map(), rec = [], md = [], lastSl = new Map();
  let eq = 1000, pk = 1000, ddw = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '';
  for (let hr = d0; hr <= d1 + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.ex.exitTs <= hr) { eq += o.not * (o.ex.r / 100); if (o.ex.re === 'SL') lastSl.set(sy, hr); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      if (rankFn) cs.sort(rankFn);
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= 8 || rec.length >= 4) continue;
        if (dropSlReentryMs > 0 && hr - (lastSl.get(t.sym) || 0) < dropSlReentryMs) continue;
        let u = 0, um = 0; for (const o of open.values()) { const b = cbs.get(o.sym).br.get(hr - HOUR); if (b) u += o.not * (o.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); um += o.m; }
        const ce = Math.max(0, eq + u), sc = t.src === 'S3' ? s3Scale : 1, m = Math.min(ce * sf * sc, Math.max(0, ce * 0.64 - um)); if (m < 10) continue;
        open.set(t.sym, { ...t, m, not: m * 2 }); rec.push(hr);
      }
    }
    let uc = 0, uw = 0; for (const o of open.values()) { const b = cbs.get(o.sym).br.get(hr); if (b) { uc += o.not * (o.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); const wp = o.dir > 0 ? b[3] : b[2]; uw += o.not * Math.max(-o.slF - 0.02, o.dir > 0 ? (wp - o.ePx) / o.ePx : (o.ePx - wp) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; ddw = Math.max(ddw, (pk - ew) / pk * 100);
    if (hr <= d1 && new Date(hr).getUTCHours() === 23) { const d = new Date(hr).toISOString().slice(0, 10); if (d !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; pd = d; } }
  }
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, ddw, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, md };
}
function bootP(a, b, B = 2000) { let win = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < B; i++) { const sa = [], sb = []; for (let j = 0; j < n; j++) { const k = Math.floor(rnd() * n); sa.push(a[k]); sb.push(b[k]); } if (mean(sa) / Math.max(1e-9, std(sa)) > mean(sb) / Math.max(1e-9, std(sb))) win++; } return win / B * 100; }
const pr = (nm, r, ref = null) => console.log(`  ${nm.padEnd(32)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DDw:${r.ddw.toFixed(1)}% SRm:${r.sr.toFixed(2)}${ref ? ` P=${bootP(r.md, ref.md).toFixed(1)}%` : ''}`);

const uBase = gatherFast('isU', () => true, 1, 48, () => 0.16, () => 0.35, { useM5: true, deadH: 12 });
const rUB = sim18(uBase);
console.log('\n--- H10 & H16: UNI_dR0 MICRO / SETTLEMENT / HOLD+DC12 ---');
pr('UNI BASE (48h TP35 M5+DC12)', rUB);
for (const [nm, fn] of [
  ['  + frDelta24 <= -2', (r) => r.frDelta24 <= -2],
  ['  + f15Clv > 0 (strong 15m)', (r) => r.mc.lClv > 0],
  ['  + f15Cvd > 0 (buy abs 1h)', (r) => r.mc.cvd1h > 0],
  ['  + f15Up >= 0.75', (r) => r.mc.upBars >= 0.75],
  ['  + wh0 < 1.0', (r) => r.w0 > 0 && r.w0 < 1.0],
  ['  + dw24 > 0 (whale adding)', (r) => r.dw24 > 0],
  ['  + distFundH <= 3h (pre)', (r) => r.distFundH <= 3],
  ['  + chg24 <= 35%', (r) => r.ch24 <= 35],
]) pr(nm, sim18(gatherFast('isU', fn, 1, 48, () => 0.16, () => 0.35, { useM5: true, deadH: 12 })), rUB);
for (const [mh, tp] of [[60, 0.35], [72, 0.35], [72, 0.45]]) pr(`  UNI ${mh}h TP${Math.round(tp * 100)} + M5+DC12`, sim18(gatherFast('isU', () => true, 1, mh, () => 0.16, () => tp, { useM5: true, deadH: 12 })), rUB);

console.log('\n--- H14 & H17: PD(gr>=25%) MICRO + S3_WF/PD DEADCUT & M5 ---');
const pBase = gatherFast('isPD', () => true, -1, 36, () => 0.12, () => 0.25);
const rPB = sim18(pBase); pr('PD BASE (gr>=25, 36h)', rPB);
for (const [nm, fn] of [
  ['  + f15Clv < 0', (r) => r.mc.lClv < 0],
  ['  + f15Cvd < 0', (r) => r.mc.cvd1h < 0],
  ['  + chg4 < 0', (r) => r.ch4 < 0],
  ['  + frDelta24 > 0', (r) => r.frDelta24 > 0],
]) pr(nm, sim18(gatherFast('isPD', fn, -1, 36, () => 0.12, () => 0.25)), rPB);
pr('  PD 48h (gr>=25)', sim18(gatherFast('isPD', () => true, -1, 48, () => 0.12, () => 0.25)), rPB);
pr('  PD + DC12', sim18(gatherFast('isPD', () => true, -1, 36, () => 0.12, () => 0.25, { deadH: 12 })), rPB);
const sBase = gatherFast('isS3', () => true, 1, 72, (r) => clamp(r.atr * 4, 0.10, 0.30), (r) => clamp(r.atr * 8, 0.20, 0.65));
const rSB = sim18(sBase, { s3Scale: 0.65 }); pr('S3_WF BASE (72h .65x)', rSB);
pr('  S3_WF + DC12', sim18(gatherFast('isS3', () => true, 1, 72, (r) => clamp(r.atr * 4, 0.10, 0.30), (r) => clamp(r.atr * 8, 0.20, 0.65), { deadH: 12 }), { s3Scale: 0.65 }), rSB);
pr('  S3_WF + M5', sim18(gatherFast('isS3', () => true, 1, 72, (r) => clamp(r.atr * 4, 0.10, 0.30), (r) => clamp(r.atr * 8, 0.20, 0.65), { useM5: true }), { s3Scale: 0.65 }), rSB);

console.log('\n--- H15: FULL CORE25 V3c SL-COOLDOWN & TIE-BREAK RANKER + CORR MATRIX ---');
const all = [...uBase, ...sBase, ...pBase];
const rAll = sim18(all); pr('V3c BASE (alpha, 24h cd)', rAll);
pr('  SL cooldown 72h', sim18(all, { dropSlReentryMs: 72 * HOUR }), rAll);
pr('  SL cooldown 7d', sim18(all, { dropSlReentryMs: 7 * DAY }), rAll);
pr('  rank: most neg fr', sim18(all, { rankFn: (a, b) => a.fr - b.fr }), rAll);
pr('  rank: highest qv24', sim18(all, { rankFn: (a, b) => b.qv - a.qv }), rAll);
pr('  rank: lowest rt0', sim18(all, { rankFn: (a, b) => (a.r0 || 50) - (b.r0 || 50) }), rAll);

const corr = (a, b) => { const ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; } return da && db ? num / Math.sqrt(da * db) : 0; };
console.log(`  Daily MTM corr: ρ(UNI,S3_WF)=${corr(rUB.md, rSB.md).toFixed(3)} | ρ(UNI,PD)=${corr(rUB.md, rPB.md).toFixed(3)} | ρ(S3_WF,PD)=${corr(rSB.md, rPB.md).toFixed(3)}`);
console.log(`\nTotal phase188 runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
