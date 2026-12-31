/**
 * PHASE 191 — TORTURE-TEST PHASE 190 ROUGH-DIAMOND BREAKTHROUGHS:
 *   1) RD1_N2_PANIC_SQZ (chg24<=-15, fr<=-2, dRet24<-2, rt0<=45, fl>=20, 72h):
 *        - Exact overlap vs UNI_dR0 & S3_WF!
 *        - 27-pt plateau (chg24 x fr x fl) + dRet24 plateau!
 *        - EX-OCT25, EX-TOP-5/10 coins, k+2..k+6h delay, TORT(k+2,5%SL,.6%RT), 1m wick parity!
 *        - Portfolio MTM lift inside CORE25 V3.1 (#31) + 2,000-draw paired bootstrap!
 *   2) PART 2 MONSTER 2D CORNER ON 6Y 695c (LONG ch24<=-10 & fr in [-3,0], NO OI/retail needed!):
 *        - Full 2021–2026 + UNSEEN_224 standalone + H1/H2 + fl/VIX conditioning!
 *   3) Honest inverted LONG side of RD5_POSFUND5 / POSFUND10 / PARA_CROWD (real funding paid!)
 *
 * ZERO edits to ANY live file or locked gainer.
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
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
let seed = 191191; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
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

function runEx(kl, fl, eIdx, eTs, ePx, dir, maxH, slF, tpF, { useM5 = false, deadH = 0, slSlip = 0.02, rtFee = 0.40, oi = null, px = null } = {}) {
  const sl = dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF), tp = tpF > 0 ? (dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF)) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0, mfe = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = (dir > 0 ? -cf : cf) * 100, hr = f + 1;
    if (dir > 0 ? l <= sl : h >= sl) { const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip)); return { r: Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fAcc - rtFee), exitTs: bts + HOUR, re: 'SL', slF, tpF, dir, entryTs: eTs, maxH }; }
    if (tp > 0 && (dir > 0 ? h >= tp : l <= tp)) return { r: tpF * 100 + fAcc - rtFee, exitTs: bts + HOUR, re: 'TP', slF, tpF, dir, entryTs: eTs, maxH };
    const hiPct = (dir > 0 ? (h - ePx) : (ePx - l)) / ePx * 100; if (hiPct > mfe) mfe = hiPct;
    const curR = (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100;
    if (useM5 && dir > 0 && hr >= 4 && curR < -5 && oi && px) {
      const mTs = bts - HOUR, oiN = +oi[mTs], oi4 = +oi[mTs - 4 * HOUR], pN = px.get(mTs) || c, p4 = px.get(mTs - 4 * HOUR);
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const dOi4 = oiN > 0 && oi4 > 0 && pN > 0 && p4 > 0 ? ((oiN / pN) - (oi4 / p4)) / (oi4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR + fAcc - rtFee), exitTs: bts + HOUR, re: 'M5', slF, tpF, dir, entryTs: eTs, maxH };
    }
    if (deadH > 0 && hr === deadH && curR < -5 && mfe < 2) return { r: Math.max(-100, curR + fAcc - rtFee), exitTs: bts + HOUR, re: 'DEAD', slF, tpF, dir, entryTs: eTs, maxH };
    if (hr === maxH) { while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; } return { r: Math.max(-100, curR + (dir > 0 ? -cf : cf) * 100 - rtFee), exitTs: bts + HOUR, re: 'TIME', slF, tpF, dir, entryTs: eTs, maxH }; }
  }
  return null;
}

const t0 = Date.now();
// ============================================================
// PART 1 & 3: 18M LOAD (N2 TORTURE + INVERTED RD5 SHORTS->LONGS!)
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
    const klArr = [], oi = {}, rt = {};
    for (const [v, ms] of VAULTS) { const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]); if (Array.isArray(k)) klArr.push(...k); if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map(), br = new Map(); for (const r of kl) { px.set(r[0], r[4]); br.set(r[0], r); }
    return { sym, kl, oi, rt, fl: parseFund(await readJson(path.join(FDIR, `${sym}.json`))), px, br };
  }));
  for (const c of ch) if (c) { loaded.push(c); cbs.set(c.sym, c); }
}
const btcM = cbs.get('BTCUSDT').px;
const fC = new Map(), tC = new Map(), gC = new Map();
for (const { kl, sym } of loaded) { if (sym === 'BTCUSDT') continue; for (let k = 24; k < kl.length; k++) { const ts = kl[k][0], ch = (kl[k][4] - kl[k - 24][4]) / kl[k - 24][4] * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (ch <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); if (ch > 0) gC.set(ts, (gC.get(ts) || 0) + 1); } }
const flAt18 = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const grAt18 = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50);

function collect18({ chgMax = -15, frMax = -2, flMin = 20, dRMax = -2, entryOff = 1, slSlip = 0.02, rtFee = 0.40 } = {}) {
  const u = [], s = [], p = [], n2 = [], inv = { PF5_L: [], PF10_L: [], PARA_L: [] };
  for (const coin of loaded) {
    if (coin.sym === 'BTCUSDT') continue;
    const { sym, kl, oi, rt, fl, px } = coin, n = kl.length;
    const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0; const lm = {};
    const ok = (id, ts) => { if (ts - (lm[id] || 0) < 24 * HOUR) return false; lm[id] = ts; return true; };
    for (let k = 48; k < n - 80; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
      if (!(c > 0 && o > 0 && ts >= d0 && ts <= d1)) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
      const mTs = ts - HOUR, pM = px.get(mTs) || c;
      const o0 = +oi[mTs], o6 = +oi[mTs - 6 * HOUR], o24 = +oi[mTs - DAY];
      const dOi = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;
      const do24 = dOi(o0, o24, pM, px.get(mTs - DAY)), do6 = dOi(o0, o6, pM, px.get(mTs - 6 * HOUR));
      const r0 = +rt[mTs] || 0, r24 = +rt[mTs - DAY] || 0, dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN;
      const p24 = px.get(ts - DAY), ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const p4 = px.get(ts - 4 * HOUR), ch4 = p4 > 0 ? (c - p4) / p4 * 100 : 0;
      const qv = qvP[k + 1] - qvP[k + 1 - 24], fl_ = flAt18(ts), gr_ = grAt18(ts);
      const bn = btcM.get(ts) || 0, b4 = btcM.get(ts - 4 * HOUR) || 0, btc4 = bn && b4 ? (bn - b4) / b4 * 100 : 0;
      const eb = kl[k + entryOff]; if (!eb || !(eb[1] > 0)) continue;
      if ((do24 >= 10 || do6 >= 6) && r0 > 0 && r0 <= 40 && fr <= -2 && ch24 > 3 && qv >= 15e6 && dr24 < 0 && ok('U', ts)) {
        const ex = runEx(kl, fl, k + entryOff, eb[0], eb[1], 1, 48, 0.16, 0.35, { useM5: true, deadH: 12, slSlip, rtFee, oi, px });
        if (ex) u.push({ sym, ts, half: halfOf(ts), entryTs: eb[0], ePx: eb[1], qv, fr, src: 'UNI', ex });
      }
      if (ch24 <= -20 && c > o && fl_ >= 35 && ch4 <= -4 && btc4 <= -1 && ok('S', ts)) {
        let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
        const atr = Math.max(0.005, (as / 14) / c);
        const ex = runEx(kl, fl, k + entryOff, eb[0], eb[1], 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65), { slSlip, rtFee });
        if (ex) s.push({ sym, ts, half: halfOf(ts), entryTs: eb[0], ePx: eb[1], qv, fr, src: 'S3', ex });
      }
      if (ch24 <= -5 && do24 >= 8 && r0 >= 60 && fr >= 1 && qv >= 15e6 && dr24 < 0 && gr_ >= 25 && ok('P', ts)) {
        const ex = runEx(kl, fl, k + entryOff, eb[0], eb[1], -1, 36, 0.12, 0.25, { slSlip, rtFee });
        if (ex) p.push({ sym, ts, half: halfOf(ts), entryTs: eb[0], ePx: eb[1], qv, fr, src: 'PD', ex });
      }
      if (ch24 <= chgMax && fr <= frMax && dr24 < dRMax && r0 > 0 && r0 <= 45 && qv >= 10e6 && fl_ >= flMin && ok('N2', ts)) {
        const ex = runEx(kl, fl, k + entryOff, eb[0], eb[1], 1, 72, 0.16, 0.35, { slSlip, rtFee });
        if (ex) n2.push({ sym, ts, half: halfOf(ts), entryTs: eb[0], ePx: eb[1], qv, fr, src: 'N2', ex });
      }
      if (entryOff === 1 && slSlip === 0.02 && rtFee === 0.40 && r0 >= 60 && dr24 < 0 && gr_ >= 25 && qv >= 15e6) {
        if (fr >= 5 && ok('PF5', ts)) { const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 36, 0.12, 0.25); if (ex) inv.PF5_L.push({ sym, ts, half: halfOf(ts), r: ex.r }); }
        if (fr >= 10 && ok('PF10', ts)) { const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 36, 0.12, 0.25); if (ex) inv.PF10_L.push({ sym, ts, half: halfOf(ts), r: ex.r }); }
        if (ch24 >= 20 && fr >= 1 && ok('PARA', ts)) { const ex = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 36, 0.12, 0.25); if (ex) inv.PARA_L.push({ sym, ts, half: halfOf(ts), r: ex.r }); }
      }
    }
  }
  return { u, s, p, n2, inv };
}

function sim18(evs, { sf = 0.08, s3Scale = 0.65, n2Scale = 0.65, dropSyms = null } = {}) {
  const seen = new Set(), list = [];
  for (const e of [...evs].sort((a, b) => a.entryTs - b.entryTs || a.fr - b.fr)) {
    if (dropSyms && dropSyms.has(e.sym)) continue;
    const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!seen.has(k)) { seen.add(k); list.push(e); }
  }
  const byTs = new Map(); for (const e of list) { const a = byTs.get(e.entryTs) || []; a.push(e); byTs.set(e.entryTs, a); }
  const open = new Map(), rec = [], md = [], symP = new Map();
  let eq = 1000, pk = 1000, ddw = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '';
  for (let hr = d0; hr <= d1 + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.ex.exitTs <= hr) { eq += o.not * (o.ex.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.ex.r); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      cs.sort((a, b) => (a.src === 'S3' && b.src === 'S3' ? b.qv - a.qv : a.fr - b.fr));
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) {
        if (open.has(t.sym) || open.size >= 8 || rec.length >= 4) continue;
        let u = 0, um = 0; for (const o of open.values()) { const b = cbs.get(o.sym).br.get(hr - HOUR); if (b) u += o.not * (o.ex.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); um += o.m; }
        const sc = t.src === 'S3' ? s3Scale : t.src === 'N2' ? n2Scale : 1;
        const ce = Math.max(0, eq + u), m = Math.min(ce * sf * sc, Math.max(0, ce * 0.64 - um)); if (m < 10) continue;
        open.set(t.sym, { ...t, m, not: m * 2 }); rec.push(hr);
      }
    }
    let uc = 0, uw = 0; for (const o of open.values()) { const b = cbs.get(o.sym).br.get(hr); if (b) { uc += o.not * (o.ex.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); const wp = o.ex.dir > 0 ? b[3] : b[2]; uw += o.not * Math.max(-o.ex.slF - 0.02, o.ex.dir > 0 ? (wp - o.ePx) / o.ePx : (o.ePx - wp) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; ddw = Math.max(ddw, (pk - ew) / pk * 100);
    if (hr <= d1 && new Date(hr).getUTCHours() === 23) { const d = dk(hr); if (d !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; pd = d; } }
  }
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, ddw, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, md, symP };
}
function bootP(a, b, B = 2000) { let win = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < B; i++) { const sa = [], sb = []; for (let j = 0; j < n; j++) { const k = Math.floor(rnd() * n); sa.push(a[k]); sb.push(b[k]); } if (mean(sa) / Math.max(1e-9, std(sa)) > mean(sb) / Math.max(1e-9, std(sb))) win++; } return win / B * 100; }

const base = collect18();
const ovU = base.n2.filter((x) => base.u.some((y) => y.sym === x.sym && Math.abs(y.ts - x.ts) < 24 * HOUR)).length;
const ovS = base.n2.filter((x) => base.s.some((y) => y.sym === x.sym && Math.abs(y.ts - x.ts) < 24 * HOUR)).length;
console.log(`=== PART 1: N2_PANIC_SQZ TORTURE (n=${base.n2.length}, overlap UNI=${ovU}, S3_WF=${ovS}) ===`);
const pN2 = (nm, arr) => {
  const rs = arr.map((x) => x.ex.r), w = rs.filter((r) => r > 0).length;
  const gw = rs.filter((r) => r > 0).reduce((a, b) => a + b, 0), gl = Math.abs(rs.filter((r) => r <= 0).reduce((a, b) => a + b, 0));
  const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => { const s = arr.filter((x) => x.half === h); return `${h.slice(0, 2)}${h.slice(3)}:${s.length}(${s.length ? mean(s.map((x) => x.ex.r)).toFixed(1) : '-'}%)`; }).join(' ');
  console.log(`  ${nm.padEnd(28)} | n=${String(arr.length).padStart(3)} WR:${(arr.length ? w / arr.length * 100 : 0).toFixed(1)}% PF:${(gl ? gw / gl : 0).toFixed(2)} avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} | ${hs}`);
};
pN2('N2 BASE (fl20,dr<-2,72h)', base.n2);
pN2('N2 EX-OCT25', base.n2.filter((x) => !(x.ts >= Date.UTC(2025, 9, 1) && x.ts < Date.UTC(2025, 10, 1))));
const n2Top5 = new Set([...base.n2].sort((a, b) => b.ex.r - a.ex.r).slice(0, 5).map((x) => x.sym));
pN2('N2 EX-TOP-5 COINS', base.n2.filter((x) => !n2Top5.has(x.sym)));
pN2('N2 k+2h delay', collect18({ entryOff: 2 }).n2);
pN2('N2 k+4h delay', collect18({ entryOff: 4 }).n2);
pN2('N2 TORT (k+2,5%SL,.6%RT)', collect18({ entryOff: 2, slSlip: 0.05, rtFee: 0.60 }).n2);

console.log('  --- 27-PT N2 PLATEAU (chg24 x fr x fl -> n / WR / avg%) ---');
for (const flMin of [15, 20, 30]) {
  const row = [];
  for (const chgMax of [-10, -15, -20]) for (const frMax of [-1, -2, -4]) {
    const a = collect18({ chgMax, frMax, flMin }).n2;
    row.push(`${Math.abs(chgMax)}/${Math.abs(frMax)}:${a.length}/${(a.filter((x) => x.ex.r > 0).length / Math.max(1, a.length) * 100).toFixed(0)}/${mean(a.map((x) => x.ex.r)).toFixed(1)}`);
  }
  console.log(`  fl>=${flMin} | ${row.join(' ')}`);
}

// 1m parity on N2!
const bySM = new Map(); for (const ev of base.n2) { const d = new Date(ev.entryTs), ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; (bySM.get(`${ev.sym}:${ym}`) || bySM.set(`${ev.sym}:${ym}`, []).get(`${ev.sym}:${ym}`)).push(ev); }
let pm = 0, pt = 0, pTS = 0, s1h = 0, s1m = 0;
for (const [key, evs] of bySM) {
  const [sym, ym] = key.split(':'), coin = cbs.get(sym);
  const loadYm = async (ty) => {
    if (ty >= '2025-07' && ty <= '2025-12') return (await readGzJson(path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', ty, `${sym}.json.gz`))) || [];
    if (ty >= '2026-01' && ty <= '2026-06') return (await readGzJson(path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', ty, `${sym}.json.gz`))) || [];
    const parts = []; for (const [v, sub] of [['token_scanner_90d_oos', 'chunks_1m'], ['token_scanner_90d', 'chunks_v2']]) for (const c of ['c1', 'c2', 'c3']) { const a = await readJson(path.join(CACHE, v, sub, c, `${sym}.json`)); if (Array.isArray(a)) parts.push(...a); }
    return parts.sort((x, y) => +x[0] - +y[0]);
  };
  const m1 = await loadYm(ym), nd = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 1)), nYm = `${nd.getUTCFullYear()}-${String(nd.getUTCMonth() + 1).padStart(2, '0')}`;
  const allB = evs.some((e) => e.entryTs + 72 * HOUR >= nd.getTime()) ? [...m1, ...(await loadYm(nYm))] : m1;
  for (const ev of evs) {
    const bars = allB.filter((r) => +r[0] >= ev.entryTs && +r[0] < ev.entryTs + 72 * HOUR); if (bars.length < 30) continue;
    const ePx = +bars[0][1], sl = ePx * 0.84, tp = ePx * 1.35;
    let q = 0; while (q < coin.fl.length && coin.fl[q].t <= ev.entryTs) q++; let cf = 0, r1 = 0, re1 = 'TIME';
    for (let i = 0; i < bars.length; i++) {
      const bts = +bars[i][0], o = +bars[i][1], h = +bars[i][2], l = +bars[i][3], c = +bars[i][4];
      while (q < coin.fl.length && coin.fl[q].t <= bts) { if (coin.fl[q].t > ev.entryTs) cf += coin.fl[q].r; q++; }
      const fA = -cf * 100;
      if (l <= sl) { r1 = Math.max(-100, (Math.min(sl, o) * 0.98 - ePx) / ePx * 100 + fA - 0.40); re1 = 'SL'; break; }
      if (h >= tp) { r1 = 35 + fA - 0.40; re1 = 'TP'; break; }
      if (i === bars.length - 1) { r1 = Math.max(-100, (c - ePx) / ePx * 100 + fA - 0.40); re1 = 'TIME'; }
    }
    pt++; if (re1 === ev.ex.re) pm++; if (ev.ex.re === 'TP' && re1 === 'SL') pTS++; s1h += ev.ex.r; s1m += r1;
  }
}
console.log(`  1m N2_PANIC_SQZ: match=${pm}/${pt} TP→SL=${pTS} avg1h=${(s1h / Math.max(1, pt)).toFixed(2)}% avg1m=${(s1m / Math.max(1, pt)).toFixed(2)}%`);

// Portfolio lift inside CORE25 V3.1!
const rV31 = sim18([...base.u, ...base.s, ...base.p]);
const rPlusN2 = sim18([...base.u, ...base.s, ...base.p, ...base.n2]);
const top10a = new Set([...rV31.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
const top10b = new Set([...rPlusN2.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
console.log(`  LIVE #31 V3.1         | n=${rV31.n} WR:${rV31.wr.toFixed(1)}% PF:${rV31.pf.toFixed(2)} $${Math.round(rV31.eq)} DDw:${rV31.ddw.toFixed(1)}% SRm:${rV31.sr.toFixed(2)} EX10:$${Math.round(sim18([...base.u, ...base.s, ...base.p], { dropSyms: top10a }).eq)}`);
console.log(`  V3.1 + N2 (*.65)      | n=${rPlusN2.n} WR:${rPlusN2.wr.toFixed(1)}% PF:${rPlusN2.pf.toFixed(2)} $${Math.round(rPlusN2.eq)} DDw:${rPlusN2.ddw.toFixed(1)}% SRm:${rPlusN2.sr.toFixed(2)} EX10:$${Math.round(sim18([...base.u, ...base.s, ...base.p, ...base.n2], { dropSyms: top10b }).eq)} P(SR)=${bootP(rPlusN2.md, rV31.md).toFixed(1)}%`);

console.log('\n=== PART 3: HONEST INVERTED LONG SIDE OF RD5 (WITH REAL FUNDING PAID!) ===');
for (const [k, arr] of Object.entries(base.inv)) {
  const rs = arr.map((x) => x.r);
  const hs = ['H2_25', 'H1_26', 'H2_26'].map((h) => { const s = arr.filter((x) => x.half === h); return `${h.slice(0, 2)}${h.slice(3)}:${s.length}(${s.length ? mean(s.map((x) => x.r)).toFixed(1) : '-'}%)`; }).join(' ');
  console.log(`  ${k.padEnd(12)} | n=${String(arr.length).padStart(3)} WR:${(rs.filter((r) => r > 0).length / Math.max(1, rs.length) * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} | ${hs}`);
}

// ============================================================
// PART 2: 6Y 695c TEST OF PART-2 MONSTER CORNER (ch24<=-10 & fr in [-3,0]!)
// ============================================================
console.log('\n=== PART 2: 6Y 695c TEST OF ch24<=-10 & fr in [-3,0] (ZERO OI/RETAIL NEEDED!) ===');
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
for (let i = 0; i < uList.length; i += 25) await Promise.all(uList.slice(i, i + 25).map(async (sym) => { if (sym === 'BTCUSDT') return; const kl = await load6(sym); if (kl.length < 300) return; const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; } for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; } }));
const c2 = { all_48: [], all_72: [], frNeg_72: [], frM2_72: [], fl20_72: [], fl20_vix22: [], ch15_frM2_fl20: [] };
for (let i = 0; i < uList.length; i += 25) await Promise.all(uList.slice(i, i + 25).map(async (sym) => {
  if (sym === 'BTCUSDT') return; const kl = await load6(sym); if (kl.length < 300) return;
  const fl = parseFund((await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`))));
  const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]); let fi = 0; const lm = {}, un = unseenSet.has(sym);
  const ok = (id, ts) => { if (ts - (lm[id] || 0) < 24 * HOUR) return false; lm[id] = ts; return true; };
  for (let k = 24; k < kl.length - 76; k++) {
    const ts = kl[k][0], c = kl[k][4]; if (ts < s6Start || ts > s6End || !(c > 0)) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
    if (fr > 0 || fr < -10) continue;
    const p24 = pxM.get(ts - DAY); if (!(p24 > 0)) continue;
    const ch24 = (c - p24) / p24 * 100; if (ch24 > -10) continue;
    const bi = hIdx(ts), fv = totArr[bi] > 0 ? flArr[bi] / totArr[bi] * 100 : 0;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;
    const e48 = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 48, 0.16, 0.35);
    const e72 = runEx(kl, fl, k + 1, eb[0], eb[1], 1, 72, 0.16, 0.35);
    if (!e48 || !e72) continue;
    if (fr >= -3 && ok('a', ts)) { c2.all_48.push({ ts, r: e48.r, un }); c2.all_72.push({ ts, r: e72.r, un }); }
    if (ok('n', ts)) c2.frNeg_72.push({ ts, r: e72.r, un });
    if (fr <= -2 && ok('m2', ts)) {
      c2.frM2_72.push({ ts, r: e72.r, un });
      if (fv >= 20) {
        c2.fl20_72.push({ ts, r: e72.r, un });
        if (getVix(ts) < 22) c2.fl20_vix22.push({ ts, r: e72.r, un });
        if (ch24 <= -15) c2.ch15_frM2_fl20.push({ ts, r: e72.r, un });
      }
    }
  }
}));
for (const [k, a] of Object.entries(c2)) {
  const rs = a.map((x) => x.r), h1 = a.filter((x) => x.ts < Date.UTC(2024, 0, 1)).map((x) => x.r), h2 = a.filter((x) => x.ts >= Date.UTC(2024, 0, 1)).map((x) => x.r), un = a.filter((x) => x.un).map((x) => x.r);
  console.log(`  6Y_${k.padEnd(15)} | n=${String(a.length).padStart(5)} WR:${(rs.filter((r) => r > 0).length / Math.max(1, rs.length) * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)} | H1:${h1.length}(${mean(h1).toFixed(2)}%) H2:${h2.length}(${mean(h2).toFixed(2)}%) UN:${un.length}(${mean(un).toFixed(2)}%)`);
}
console.log(`\nTotal phase191 runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
