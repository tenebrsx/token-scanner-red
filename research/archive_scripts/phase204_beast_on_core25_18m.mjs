/**
 * PHASE 204 — BEAST INDICATORS ON #31 CORE25 V3.1 (18M REAL 1H OI/RETAIL/FUNDING, ZERO LOCKED EDITS!)
 *
 * Tests every surviving Beast indicator on our strongest 18M machine (#31 CORE25 V3.1):
 *   1) Per-sleeve breakdown (UNI_dR0, S3_WF, PD_dR0) split by:
 *        Stables30d <= +2% vs > +2%
 *        DVOL5d <= +3 vs > +3
 *        10Y20d <= +0.10 vs > +0.10
 *        BTC < SMA50d vs >= SMA50d
 *   2) Full $1,000 MTM portfolio sims (8% 2x, det tie-break, EX-TOP-10, DSR500, P0):
 *        #31 baseline vs 10Y half-size S3_WF vs DVOL5d scale vs Stables30d gating on PD_dR0/UNI_dR0
 *        vs #31 + #38 FHI96_BEAR_WEATHER / #39 FHI96_MACRO_LIQ (80/20 & 85/15 non-competing!)
 *   3) Torture test (k+2, 5% SL, 0.60% RT) on baseline vs Beast upgrade!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDIR = path.join(CACHE, 'mega_7y/funding');
const FDATA = path.join(CACHE, 'frontier_data');
const DAY = 86_400_000, HOUR = 3_600_000, WEEK = 7 * DAY;
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const d0 = Date.UTC(2025, 6, 1), d1 = Date.UTC(2026, 11, 25);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 4, 0) / a.length : 3; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const half18 = (ts) => (ts < Date.UTC(2026, 0, 1) ? 'H2_25' : ts < Date.UTC(2026, 6, 1) ? 'H1_26' : 'H2_26');
const dayKeyLag1 = (ts) => new Date(ts - DAY).toISOString().slice(0, 10);
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804014327 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(dr, nT = 500) { const T = dr.length, s = std(dr); if (T < 30 || !(s > 0)) return 0; const srD = mean(dr) / s, sk = skew(dr), ku = kurt(dr), g = 0.5772156649; const z = (n) => Math.max(0, Math.sqrt(2 * Math.log(n)) - (Math.log(Math.log(n)) + Math.log(4 * Math.PI)) / (2 * Math.sqrt(2 * Math.log(n)))); const eM = ((1 - g) * z(nT) + g * z(nT * Math.E)) / Math.sqrt(T); return normCdf((srD - eM) * Math.sqrt(T - 1) / Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))); }
function corr(a, b) { const n = Math.min(a.length, b.length); if (n < 5) return 0; const ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n)); let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; } return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0; }
let seed = 204204; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function bootPGt(a, b, B = 2000) { const n = Math.min(a.length, b.length); let w = 0; for (let i = 0; i < B; i++) { let sa = 0, sa2 = 0, sb = 0, sb2 = 0; for (let j = 0; j < n; j++) { const k = Math.floor(rnd() * n); sa += a[k]; sa2 += a[k] * a[k]; sb += b[k]; sb2 += b[k] * b[k]; } const ma = sa / n, mb = sb / n; if (ma / Math.sqrt(Math.max(1e-12, sa2 / n - ma * ma)) > mb / Math.sqrt(Math.max(1e-12, sb2 / n - mb * mb))) w++; } return w / B * 100; }

async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readText(fp) { try { return await fs.readFile(fp, 'utf8'); } catch { return ''; } }
function parseFund(arr) { const seen = new Set(), out = []; if (!Array.isArray(arr)) return out; for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); } return out.sort((a, b) => a.t - b.t); }
function buildFp(fl) { const ts = new Float64Array(fl.length), pref = new Float64Array(fl.length + 1); for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; } return { ts, pref }; }
function ub(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
function fSum(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]; }
function makeDayLookup(pairs) { pairs.sort((a, b) => a[0].localeCompare(b[0])); const memo = new Map(); return (ts, back = 0) => { const dk = new Date(ts - (1 + back) * DAY).toISOString().slice(0, 10); if (memo.has(dk)) return memo.get(dk); let lo = 0, hi = pairs.length - 1, ans = NaN; while (lo <= hi) { const m = (lo + hi) >> 1; if (pairs[m][0] <= dk) { ans = pairs[m][1]; lo = m + 1; } else hi = m - 1; } memo.set(dk, ans); return ans; }; }
const parseFred = (txt) => txt.split('\n').slice(1).map((l) => { const [d, v] = l.trim().split(','); return [d, +v]; }).filter(([d, v]) => d && Number.isFinite(v) && v > 0);
const parseJD = (arr, idx) => (arr || []).map((r) => [new Date(+r[0]).toISOString().slice(0, 10), +r[idx]]).filter(([, v]) => Number.isFinite(v) && v > 0);
const dvolAt = makeDayLookup(parseJD(await readJson(path.join(FDATA, 'dvol_BTC.json')), 4));
const stAt = makeDayLookup(parseJD(await readJson(path.join(FDATA, 'defillama_stables.json')), 1));
const y10At = makeDayLookup(parseFred(await readText(path.join(FDATA, 'fred_DGS10.csv'))));
const fngAt = makeDayLookup(parseJD(await readJson(path.join(FDATA, 'fng.json')), 1));

const agg1h = (kl) => { const mp = new Map(); for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); };

function runTrade(kl, fp, eIdx, eTs, ePx, dir, maxH, slF, tpF, { useM5 = false, deadH = 0, slSlip = 0.02, rtFee = 0.40, oi = null, px = null, fl = null } = {}) {
  if (eIdx < 0 || eIdx + maxH >= kl.length || !(ePx > 0)) return null;
  const isS = dir < 0, sl = isS ? ePx * (1 + slF) : ePx * (1 - slF), tp = tpF > 0 ? (isS ? ePx * (1 - tpF) : ePx * (1 + tpF)) : 0;
  let mfe = 0, q = 0; if (useM5 && fl) while (q < fl.length && fl[q].t <= eTs) q++;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) return null;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) * (1 + slSlip) : Math.min(sl, o) * (1 - slSlip); return { r: Math.max(-100, (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100 + (isS ? 1 : -1) * fSum(fp, eTs, bts) * 100 - rtFee), exitTs: bts + HOUR, re: 'SL', slF, dir, entryTs: eTs, ePx }; }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) return { r: tpF * 100 + (isS ? 1 : -1) * fSum(fp, eTs, bts) * 100 - rtFee, exitTs: bts + HOUR, re: 'TP', slF, dir, entryTs: eTs, ePx };
    const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav;
    const curR = isS ? (ePx - c) / ePx * 100 : (c - ePx) / ePx * 100, hr = f + 1;
    if (useM5 && !isS && hr >= 4 && curR < -5 && oi && px && fl) {
      while (q < fl.length && fl[q].t <= bts) q++;
      const frBps = (fl.length && q > 0 ? fl[q - 1].r : 0) * 10000;
      const mTs = bts - HOUR, oN = +oi[mTs], o4 = +oi[mTs - 4 * HOUR], pN = px.get(mTs) || c, p4 = px.get(mTs - 4 * HOUR);
      const dOi4 = oN > 0 && o4 > 0 && pN > 0 && p4 > 0 ? ((oN / pN) - (o4 / p4)) / (o4 / p4) * 100 : 0;
      if (frBps >= 2 || dOi4 <= -10) return { r: Math.max(-100, curR - fSum(fp, eTs, bts) * 100 - rtFee), exitTs: bts + HOUR, re: 'M5', slF, dir, entryTs: eTs, ePx };
    }
    if (deadH > 0 && hr === deadH && curR < -5 && mfe < 2) return { r: Math.max(-100, curR + (isS ? 1 : -1) * fSum(fp, eTs, bts) * 100 - rtFee), exitTs: bts + HOUR, re: 'DEAD', slF, dir, entryTs: eTs, ePx };
    if (hr === maxH) return { r: Math.max(-100, curR + (isS ? 1 : -1) * fSum(fp, eTs, bts + HOUR) * 100 - rtFee), exitTs: bts + HOUR, re: 'TIME', slF, dir, entryTs: eTs, ePx };
  }
  return null;
}

const t0 = Date.now();
const sSet = new Set(['BTCUSDT']);
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) sSet.add(s); }
const cbs = new Map(), loaded = [], syms = [...sSet].sort(); let btcPx = new Map(), btcKl = [];
for (let i = 0; i < syms.length; i += 30) {
  const ch = await Promise.all(syms.slice(i, i + 30).map(async (sym) => {
    const klArr = [], oi = {}, rt = {};
    for (const [v, ms] of VAULTS) { const [k, m] = await Promise.all([readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)), readJson(path.join(CACHE, v, ms, `${sym}.json`))]); if (Array.isArray(k)) klArr.push(...k); if (m?.oi1h) Object.assign(oi, m.oi1h); if (m?.retail1h) Object.assign(rt, m.retail1h); }
    if (klArr.length < 2000 || (sym !== 'BTCUSDT' && Object.keys(oi).length < 500)) return null;
    const kl = agg1h(klArr), px = new Map(), br = new Map(); for (const r of kl) { px.set(r[0], r[4]); br.set(r[0], r); }
    const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
    return { sym, kl, br, oi, rt, fl, fp: buildFp(fl), px };
  }));
  for (const c of ch) if (c) { loaded.push(c); cbs.set(c.sym, c); if (c.sym === 'BTCUSDT') { btcPx = c.px; btcKl = c.kl; } }
}
const btcSma50 = new Map(); for (let k = 1200; k < btcKl.length; k++) { let s = 0; for (let j = k - 1199; j <= k; j++) s += btcKl[j][4]; btcSma50.set(btcKl[k][0], s / 1200); }
const brMap = new Map(), alt30 = new Map();
for (const c of loaded) if (c.sym !== 'BTCUSDT') for (let k = 48; k < c.kl.length; k++) {
  const ts = c.kl[k][0]; if (ts < d0 || ts > d1) continue;
  const p24 = c.px.get(ts - DAY); if (p24 > 0) { const ch = (c.kl[k][4] - p24) / p24 * 100; const b = brMap.get(ts) || { n: 0, up: 0, fl: 0 }; b.n++; if (ch > 0) b.up++; if (ch <= -10) b.fl++; brMap.set(ts, b); }
  const p30 = c.px.get(ts - 30 * DAY); if (p30 > 0) { const b = alt30.get(ts) || { n: 0, dn: 0 }; b.n++; if (c.kl[k][4] < p30) b.dn++; alt30.set(ts, b); }
}
const grAt = (ts) => { const b = brMap.get(ts); return b && b.n >= 20 ? b.up / b.n * 100 : 50; };
const flAt = (ts) => { const b = brMap.get(ts); return b && b.n >= 20 ? b.fl / b.n * 100 : 0; };
const abAt = (ts) => { const b = alt30.get(ts); return b && b.n >= 20 ? b.dn / b.n * 100 : NaN; };
const dOiFn = (a, b, pa, pb) => a > 0 && b > 0 && pa > 0 && pb > 0 ? ((a / pa) - (b / pb)) / (b / pb) * 100 : NaN;

function scan({ entryOff = 1, slSlip = 0.02, rtFee = 0.40 } = {}) {
  const out = { UNI: [], S3: [], PD: [], FHI38: [], FHI39: [] };
  for (const coin of loaded) {
    if (coin.sym === 'BTCUSDT') continue;
    const { sym, kl, oi, rt, fl, fp, px } = coin, n = kl.length, qvP = new Float64Array(n + 1);
    for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0; const lm = {};
    const push = (id, ts, qv, src, ex, meta, cd = 6 * HOUR) => { if (!ex || ts - (lm[id] || 0) < cd) return; lm[id] = ts; out[id].push({ sym, ts, half: half18(ts), qv, src, ...ex, ...meta }); };
    for (let k = 48; k < n - 80; k++) {
      const ts = kl[k][0], o = kl[k][1], h = kl[k][2], c = kl[k][4];
      if (ts < d0 || ts > d1 || !(c > 0 && o > 0)) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = (fl.length && fl[fi].t <= ts ? fl[fi].r : 0) * 10000;
      const qv = qvP[k + 1] - qvP[k + 1 - 24]; if (qv < 10e6) continue;
      const eb = kl[k + entryOff]; if (!eb || !(eb[1] > 0)) continue;
      const mTs = ts - HOUR, pM = px.get(mTs) || c;
      const do24 = dOiFn(+oi[mTs], +oi[mTs - DAY], pM, px.get(mTs - DAY)), do6 = dOiFn(+oi[mTs], +oi[mTs - 6 * HOUR], pM, px.get(mTs - 6 * HOUR));
      const r0 = +rt[mTs] || 0, r24 = +rt[mTs - DAY] || 0, dr24 = r0 > 0 && r24 > 0 ? r0 - r24 : NaN;
      const p4 = px.get(ts - 4 * HOUR), p24 = px.get(ts - DAY), p7 = px.get(ts - WEEK), p14 = px.get(ts - 14 * DAY);
      const ch4 = p4 > 0 ? (c - p4) / p4 * 100 : NaN, ch24 = p24 > 0 ? (c - p24) / p24 * 100 : NaN;
      const b0 = btcPx.get(ts) || 0, b4 = btcPx.get(ts - 4 * HOUR) || 0, b24 = btcPx.get(ts - DAY) || 0, b50 = btcSma50.get(ts);
      const btc4 = b0 && b4 ? (b0 - b4) / b4 * 100 : 0, btc24 = b0 && b24 ? (b0 - b24) / b24 * 100 : NaN;
      const st0 = stAt(ts), st30 = stAt(ts, 30), stChg30 = st0 > 0 && st30 > 0 ? (st0 - st30) / st30 * 100 : NaN;
      const dv0 = dvolAt(ts), dv5 = dvolAt(ts, 5), dvChg5 = Number.isFinite(dv0) && Number.isFinite(dv5) ? dv0 - dv5 : NaN;
      const y0 = y10At(ts), y20 = y10At(ts, 20), yChg20 = Number.isFinite(y0) && Number.isFinite(y20) ? y0 - y20 : NaN;
      const fng = fngAt(ts), gr = grAt(ts), flR = flAt(ts), ab = abAt(ts);
      const bBear = Number.isFinite(b50) && b0 < b50, ab60 = Number.isFinite(ab) && ab >= 60;
      const okSt = !Number.isFinite(stChg30) || stChg30 <= 2, okDv = !Number.isFinite(dvChg5) || dvChg5 <= 3;
      const meta = { stChg30, dvChg5, yChg20, bBear, ab60, okSt, okDv, dr24, fr };

      if ((do24 >= 10 || do6 >= 6) && r0 > 0 && r0 <= 40 && fr <= -2 && ch24 > 3 && qv >= 15e6 && dr24 < 0)
        push('UNI', ts, qv, 'UNI', runTrade(kl, fp, k + entryOff, eb[0], eb[1], 1, 48, 0.16, 0.35, { useM5: true, deadH: 12, slSlip, rtFee, oi, px, fl }), meta);
      if (ch24 <= -20 && c > o && flR >= 35 && ch4 <= -4 && btc4 <= -1) {
        let as = 0; for (let j = k - 13; j <= k; j++) as += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
        const atr = Math.max(0.005, (as / 14) / c);
        push('S3', ts, qv, 'S3', runTrade(kl, fp, k + entryOff, eb[0], eb[1], 1, 72, clamp(atr * 4, 0.10, 0.30), clamp(atr * 8, 0.20, 0.65), { slSlip, rtFee }), meta);
      }
      if (ch24 <= -5 && do24 >= 8 && r0 >= 60 && fr >= 1 && qv >= 15e6 && dr24 < 0 && fng < 45 && gr >= 25)
        push('PD', ts, qv, 'PD', runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 36, 0.12, 0.25, { slSlip, rtFee }), meta);
      if (k >= 96 && btc24 > 0 && p7 > 0 && c <= p7 && p14 > 0 && c <= p14 && okSt && okDv) {
        let hi96 = 0; for (let j = k - 96; j < k; j++) if (kl[j][2] > hi96) hi96 = kl[j][2];
        if (h > hi96 && c < hi96 && c < o) {
          const ex = runTrade(kl, fp, k + entryOff, eb[0], eb[1], -1, 72, 0.25, 0.20, { slSlip, rtFee });
          push('FHI39', ts, qv, 'SS', ex, meta, DAY);
          if (bBear && ab60) push('FHI38', ts, qv, 'SS', ex, meta, DAY);
        }
      }
    }
  }
  return out;
}

const B = scan(), T = scan({ entryOff: 2, slSlip: 0.05, rtFee: 0.60 });
console.log(`Loaded ${loaded.length} 18M coins in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

console.log('\n=== PART 1: #31 CORE25 V3.1 PER-SLEEVE BEAST SPLITS (18M REAL 1H OI/RETAIL/FUNDING) ===');
for (const slv of ['UNI', 'S3', 'PD']) {
  const arr = B[slv];
  console.log(`\n--- Sleeve ${slv} (n=${arr.length}, avg=${mean(arr.map((x) => x.r)).toFixed(2)}%) ---`);
  for (const [nm, fn] of [
    ['Stables30d <= +2%', (x) => x.okSt], ['Stables30d > +2%', (x) => !x.okSt],
    ['DVOL5d <= +3', (x) => x.okDv], ['DVOL5d > +3', (x) => !x.okDv],
    ['10Y20d <= +0.10', (x) => !Number.isFinite(x.yChg20) || x.yChg20 <= 0.10], ['10Y20d > +0.10', (x) => x.yChg20 > 0.10],
    ['BTC < SMA50d', (x) => x.bBear], ['BTC >= SMA50d', (x) => !x.bBear],
  ]) {
    const s = arr.filter(fn); if (s.length < 5) continue;
    const rs = s.map((x) => x.r);
    console.log(`  ${nm.padEnd(20)} | n=${String(s.length).padStart(3)} WR:${(rs.filter((r) => r > 0).length / rs.length * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}%`);
  }
}

const dedup = (arr) => { const s = new Set(), o = []; for (const e of [...arr].sort((a, b) => a.entryTs - b.entryTs || b.qv - a.qv || a.sym.localeCompare(b.sym))) { const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!s.has(k)) { s.add(k); o.push(e); } } return o; };
function sim(evs, { sf = 0.08, lev = 2, maxConc = 8, maxPer12h = 4, mt = 0.64, scaleFn = null, dropSyms = null } = {}) {
  const list = dedup(evs).filter((e) => !dropSyms || !dropSyms.has(e.sym));
  const byTs = new Map(); for (const e of list) (byTs.get(e.entryTs) || byTs.set(e.entryTs, []).get(e.entryTs)).push(e);
  for (const cs of byTs.values()) cs.sort((a, b) => b.qv - a.qv || a.sym.localeCompare(b.sym));
  const open = new Map(), rec = [], md = [], symP = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, pd = '';
  for (let hr = d0; hr <= d1 + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.exitTs <= hr) { eq += o.not * (o.r / 100); symP.set(sy, (symP.get(sy) || 0) + o.r); if (o.r > 0) { w++; gw += o.r; } else gl += Math.abs(o.r); n++; open.delete(sy); }
    const cs = byTs.get(hr); if (cs) {
      while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift();
      for (const t of cs) { if (open.has(t.sym) || open.size >= maxConc || rec.length >= maxPer12h) continue; let u = 0, um = 0; for (const o of open.values()) { const b = cbs.get(o.sym).br.get(hr - HOUR); if (b) u += o.not * (o.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); um += o.m; } const ce = Math.max(0, eq + u), sc = (t.src === 'S3' ? 0.65 : 1) * (scaleFn ? scaleFn(t) : 1), m = Math.min(ce * sf * sc, Math.max(0, ce * mt - um)); if (m < 10) continue; open.set(t.sym, { ...t, m, not: m * lev }); rec.push(hr); }
    }
    let uc = 0, uw = 0; for (const o of open.values()) { const b = cbs.get(o.sym).br.get(hr); if (b) { uc += o.not * (o.dir > 0 ? (b[4] - o.ePx) / o.ePx : (o.ePx - b[4]) / o.ePx); const wp = o.dir > 0 ? b[3] : b[2]; uw += o.not * Math.max(-(o.slF + 0.02), o.dir > 0 ? (wp - o.ePx) / o.ePx : (o.ePx - wp) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; dd = Math.max(dd, pk > 0 ? (pk - ew) / pk * 100 : 0);
    if (hr <= d1 && new Date(hr).getUTCHours() === 23) { const dk = new Date(hr).toISOString().slice(0, 10); if (dk !== pd) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; pd = dk; } }
  }
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, dsr500: dsr(md, 500) * 100, md, symP };
}
const rep = (nm, evs, opts = {}, ref = null) => {
  const r = sim(evs, opts), top10 = new Set([...r.symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const ex10 = sim(evs, { ...opts, dropSyms: top10 });
  console.log(`  ${nm.padEnd(32)} | n=${String(r.n).padStart(3)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} $${String(Math.round(r.eq)).padStart(5)} DD:${r.dd.toFixed(1)}% SRm:${r.sr.toFixed(2)} DSR:${r.dsr500.toFixed(0)}% EX10:$${Math.round(ex10.eq)}${ref ? ` P>31=${bootPGt(r.md, ref.md).toFixed(1)}%` : ''}`);
  return r;
};

console.log('\n=== PART 2: #31 CORE25 V3.1 + BEAST RULES (18M, 8% 2x) ===');
const base31 = [...B.UNI, ...B.S3, ...B.PD], tort31 = [...T.UNI, ...T.S3, ...T.PD];
const r31 = rep('#31 CORE25 V3.1 (baseline)', base31);
rep('#31 + S3 10Y>0.10 half-size', base31, { scaleFn: (t) => t.src === 'S3' && t.yChg20 > 0.10 ? 0.5 : 1 }, r31);
rep('#31 + PD Stables<=2 & DV<=3', [...B.UNI, ...B.S3, ...B.PD.filter((x) => x.okSt && x.okDv)], {}, r31);
rep('#31 + ALL Beast (S3 10Y + PD)', [...B.UNI, ...B.S3, ...B.PD.filter((x) => x.okSt && x.okDv)], { scaleFn: (t) => t.src === 'S3' && t.yChg20 > 0.10 ? 0.5 : 1 }, r31);
rep('TORT #31 baseline', tort31);
rep('TORT #31 + ALL Beast', [...T.UNI, ...T.S3, ...T.PD.filter((x) => x.okSt && x.okDv)], { scaleFn: (t) => t.src === 'S3' && t.yChg20 > 0.10 ? 0.5 : 1 });

console.log('\n=== PART 3: NON-COMPETING BLENDS #31 + #38 / #39 (18M) ===');
const P20 = { sf: 0.05, lev: 1, maxConc: 20, maxPer12h: 8, mt: 1.0 };
const r38 = rep('#38 FHI96_BEAR_WEATHER solo', B.FHI38, P20);
const r39 = rep('#39 FHI96_MACRO_LIQ solo', B.FHI39, P20);
for (const [nm, sl] of [['#38', r38], ['#39', r39]]) {
  for (const w of [0.15, 0.20, 0.30]) {
    const mdB = r31.md.map((x, i) => (1 - w) * x + w * (sl.md[i] || 0));
    let eq = 1000, pk = 1000, dd = 0; for (const d of mdB) { eq *= (1 + d); if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); }
    const sr = std(mdB) > 0 ? mean(mdB) / std(mdB) * Math.sqrt(365) : 0;
    console.log(`  ${Math.round((1 - w) * 100)}/${Math.round(w * 100)} #31 + ${nm}`.padEnd(34) + ` | $${String(Math.round(eq)).padStart(5)} DDd:${dd.toFixed(1)}% SRm:${sr.toFixed(2)} (vs ${r31.sr.toFixed(2)}) DSR:${(dsr(mdB, 500) * 100).toFixed(0)}% ρ=${corr(r31.md, sl.md).toFixed(3)} P>31=${bootPGt(mdB, r31.md).toFixed(1)}%`);
  }
}
console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
