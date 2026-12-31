/**
 * PHASE 210 — EXACT 18M 1m INTRABAR WICK PARITY + B_SIMPLE_3 96h×SL/TP PLATEAU + C-34 CHECK
 * Uses exact phase202/199b streaming 1m loader (zero OOM, SL before TP).
 * ZERO edits to any live or locked file.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000, WEEK = 7 * DAY;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const FDATA = path.join(CACHE, 'frontier_data');
const A1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const UNSEEN_KL = path.join(CACHE, 'unseen_2025_2026_listings/klines1h');
const UNSEEN_F = path.join(CACHE, 'unseen_2025_2026_listings/funding');
const VAULTS = [
  ['token_scanner_2025_h2', 'metrics_h2_2025'],
  ['token_scanner_2026_h1', 'metrics_h1'],
  ['token_scanner_90d_oos', 'metrics90d'],
  ['token_scanner_90d', 'metrics90d'],
];
const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const PRE_H = 220 * 24, TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 220, TOTAL_D = Math.ceil((s6End - s6Start) / DAY) + 5;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR), dIdx = (ts) => Math.floor((ts - s6Start) / DAY);
const BASE_DAY = Math.floor(s6Start / DAY);
const D2025_07 = Date.UTC(2025, 6, 1);
const dkOf = (ts) => new Date(ts).toISOString().slice(0, 10);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const skew = (a) => { if (a.length < 3) return 0; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 3, 0) / a.length : 0; };
const kurt = (a) => { if (a.length < 4) return 3; const m = mean(a), s = std(a); return s > 0 ? a.reduce((acc, x) => acc + ((x - m) / s) ** 4, 0) / a.length : 3; };
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804014327 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
function dsr(dr, nT = 500) {
  const T = dr.length, s = std(dr); if (T < 30 || !(s > 0)) return 0;
  const srD = mean(dr) / s, sk = skew(dr), ku = kurt(dr), g = 0.5772156649;
  const z = (n) => Math.max(0, Math.sqrt(2 * Math.log(n)) - (Math.log(Math.log(n)) + Math.log(4 * Math.PI)) / (2 * Math.sqrt(2 * Math.log(n))));
  const eM = ((1 - g) * z(nT) + g * z(nT * Math.E)) / Math.sqrt(T);
  return normCdf((srD - eM) * Math.sqrt(T - 1) / Math.sqrt(Math.max(1e-9, 1 - sk * srD + ((ku - 1) / 4) * srD * srD)));
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readGzJson(fp) { try { return JSON.parse(zlib.gunzipSync(await fs.readFile(fp)).toString('utf8')); } catch { return null; } }
async function loadMonth1m(sym, ym) {
  if (ym >= '2025-07' && ym <= '2025-12') return (await readGzJson(path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', ym, `${sym}.json.gz`))) || [];
  if (ym >= '2026-01' && ym <= '2026-06') return (await readGzJson(path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', ym, `${sym}.json.gz`))) || [];
  const mp = new Map();
  for (const [v, sub] of [['token_scanner_90d_oos', 'chunks_1m'], ['token_scanner_90d', 'chunks_v2']]) {
    const arr = (await readGzJson(path.join(CACHE, v, sub, ym, `${sym}.json.gz`))) || [];
    for (const r of arr) { const t = +r[0]; if (t > 0) mp.set(t, r); }
  }
  return [...mp.values()].sort((a, b) => +a[0] - +b[0]);
}
function parseFund(arr) { const s = new Set(), o = []; if (!Array.isArray(arr)) return o; for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || s.has(t)) continue; s.add(t); o.push({ t, r }); } return o.sort((a, b) => a.t - b.t); }
function buildFp(fl) { const ts = new Float64Array(fl.length), pref = new Float64Array(fl.length + 1); for (let i = 0; i < fl.length; i++) { ts[i] = fl[i].t; pref[i + 1] = pref[i] + fl[i].r; } return { ts, pref }; }
function ub(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= x) lo = m + 1; else hi = m; } return lo; }
function fSum(fp, s, e) { return !fp.ts.length || e <= s ? 0 : fp.pref[ub(fp.ts, e)] - fp.pref[ub(fp.ts, s)]; }
function buildMacroArr(pairs) {
  const sorted = pairs.sort((a, b) => a[0] - b[0]); const OFF = 250;
  const arr = new Float64Array(TOTAL_D + 300).fill(NaN); let pi = 0, last = NaN;
  for (let d = -OFF; d < TOTAL_D + 40; d++) { while (pi < sorted.length && sorted[pi][0] <= BASE_DAY + d) { last = sorted[pi][1]; pi++; } arr[d + OFF] = last; }
  return (ts, lag = 1) => { const idx = Math.floor(ts / DAY) - BASE_DAY - lag + OFF; return idx >= 0 && idx < arr.length ? arr[idx] : NaN; };
}
const parseJsonDay = (arr, idx) => (arr || []).map((r) => [Math.floor(+r[0] / DAY), +r[idx]]).filter(([d, v]) => Number.isFinite(d) && Number.isFinite(v) && v > 0);

const t0 = Date.now();
const [dvBtcR, stR] = await Promise.all([readJson(path.join(FDATA, 'dvol_BTC.json')), readJson(path.join(FDATA, 'defillama_stables.json'))]);
const dvolAt = buildMacroArr(parseJsonDay(dvBtcR, 4)), stAt = buildMacroArr(parseJsonDay(stR, 1));
const unseenSet = new Set(); for (const f of await fs.readdir(UNSEEN_KL)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) unseenSet.add(s); }
const uSet = new Set(['BTCUSDT', ...unseenSet]);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();
async function loadCoin6y(sym, extraBackH = 400) {
  const mp = new Map();
  const [arch, un, ...vks] = await Promise.all([readJson(path.join(A1H, `${sym}.json`)), unseenSet.has(sym) ? readJson(path.join(UNSEEN_KL, `${sym}.json`)) : null, ...VAULTS.map(([v]) => readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`)))]);
  for (const arr of [arch, un]) if (Array.isArray(arr)) for (const r of arr) { const ts = +r[0], c = +r[4], v = +r[5] || 0, qv = +r[7] || +r[6] || v * c; if (ts >= s6Start - extraBackH * HOUR && ts <= s6End + 200 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c, qv]); }
  for (const k of vks) if (Array.isArray(k)) for (const r of k) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (ts < s6Start - extraBackH * HOUR || ts > s6End + 200 * HOUR || !(c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

const btcKl = await loadCoin6y('BTCUSDT', PRE_H + 50), btcFS = s6Start - PRE_H * HOUR, bLen = PRE_H + TOTAL_H;
const btcC = new Float64Array(bLen); for (const r of btcKl) { const i = Math.floor((r[0] - btcFS) / HOUR); if (i >= 0 && i < bLen) btcC[i] = r[4]; }
const btcP = new Float64Array(bLen + 1), btcCnt = new Int32Array(bLen + 1);
for (let i = 0; i < bLen; i++) { btcP[i + 1] = btcP[i] + btcC[i]; btcCnt[i + 1] = btcCnt[i] + (btcC[i] > 0 ? 1 : 0); }
const altT30 = new Int16Array(TOTAL_H), altD30 = new Int16Array(TOTAL_H), COINS = [];
for (let i = 0; i < uList.length; i += 30) {
  await Promise.all(uList.slice(i, i + 30).map(async (sym) => {
    if (sym === 'BTCUSDT') return; const kl = await loadCoin6y(sym); if (kl.length < 300) return;
    const fp = buildFp(parseFund((await readJson(path.join(FDIR, `${sym}.json`))) || (await readJson(path.join(UNSEEN_F, `${sym}.json`)))));
    const p = new Float32Array(TOTAL_H), n = kl.length;
    const tsA = new Float64Array(n), oA = new Float32Array(n), hA = new Float32Array(n), lA = new Float32Array(n), cA = new Float32Array(n), qvP = new Float64Array(n + 1);
    const ch7A = new Float32Array(n).fill(NaN), ch14A = new Float32Array(n).fill(NaN);
    for (let k = 0; k < n; k++) { const r = kl[k]; tsA[k] = r[0]; oA[k] = r[1]; hA[k] = r[2]; lA[k] = r[3]; cA[k] = r[4]; qvP[k + 1] = qvP[k] + r[5]; const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
    let p7i = 0, p14i = 0;
    for (let k = 0; k < n; k++) { const t = tsA[k], c = cA[k]; while (p7i < k && tsA[p7i] < t - WEEK) p7i++; if (tsA[p7i] === t - WEEK && cA[p7i] > 0) ch7A[k] = (c - cA[p7i]) / cA[p7i] * 100; while (p14i < k && tsA[p14i] < t - 14 * DAY) p14i++; if (tsA[p14i] === t - 14 * DAY && cA[p14i] > 0) ch14A[k] = (c - cA[p14i]) / cA[p14i] * 100; }
    for (let j = 720; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 720] > 0) { altT30[j]++; if (p[j] < p[j - 720]) altD30[j]++; }
    COINS.push({ sym, n, tsA, oA, hA, lA, cA, qvP, ch7A, ch14A, fp });
  }));
}
const abAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && altT30[j] >= 20 ? altD30[j] / altT30[j] * 100 : NaN; };

function scan(maxH, slF, tpF) {
  const out = [];
  for (let ci = 0; ci < COINS.length; ci++) {
    const co = COINS[ci]; if (co.n < 400) continue; let lastTs = 0;
    for (let k = 96; k < co.n - maxH - 3; k++) {
      const ts = co.tsA[k]; if (ts < s6Start || ts > s6End || ts - lastTs < DAY) continue;
      const o = co.oA[k], h = co.hA[k], c = co.cA[k]; if (!(c > 0 && o > 0 && c < o)) continue;
      const qv = co.qvP[k + 1] - co.qvP[k + 1 - 24]; if (qv < 10e6) continue;
      if (!Number.isFinite(co.ch7A[k]) || co.ch7A[k] > 0 || !Number.isFinite(co.ch14A[k]) || co.ch14A[k] > 0) continue;
      const bi = Math.floor((ts - btcFS) / HOUR); if (bi < 50 * 24 || bi >= bLen || !(btcC[bi] > 0 && btcC[bi - 24] > 0) || btcC[bi] <= btcC[bi - 24]) continue;
      let hi = 0; for (let j = k - 96; j < k; j++) if (co.hA[j] > hi) hi = co.hA[j];
      if (!(h > hi && c < hi)) continue;
      const eIdx = k + 1, ePx = co.oA[eIdx], eTs = co.tsA[eIdx]; if (!(ePx > 0)) continue;
      const sl = ePx * (1 + slF), tp = ePx * (1 - tpF);
      let res = null;
      for (let f = 0; f < maxH; f++) {
        const idx = eIdx + f, bts = co.tsA[idx], bo = co.oA[idx], bh = co.hA[idx], bl = co.lA[idx], bc = co.cA[idx];
        if (bh >= sl) { const xp = Math.max(sl, bo) * 1.02; res = { r: Math.max(-100, (ePx - xp) / ePx * 100 + fSum(co.fp, eTs, bts) * 100 - 0.40), re: 'SL', exitTs: bts + HOUR, holdH: f + 1 }; break; }
        if (bl <= tp) { res = { r: Math.max(-100, tpF * 100 + fSum(co.fp, eTs, bts) * 100 - 0.40), re: 'TP', exitTs: bts + HOUR, holdH: f + 1 }; break; }
        if (f + 1 === maxH) res = { r: Math.max(-100, (ePx - bc) / ePx * 100 + fSum(co.fp, eTs, bts + HOUR) * 100 - 0.40), re: 'TIME', exitTs: bts + HOUR, holdH: maxH };
      }
      if (!res) continue; lastTs = ts;
      const st0 = stAt(ts, 1), st30 = stAt(ts, 31), stChg30 = st0 > 0 && st30 > 0 ? (st0 - st30) / st30 * 100 : NaN;
      const dv0 = dvolAt(ts, 1), dv5 = dvolAt(ts, 6), dvChg5 = Number.isFinite(dv0) && Number.isFinite(dv5) ? dv0 - dv5 : NaN;
      const cnt50 = btcCnt[bi + 1] - btcCnt[bi + 1 - 1200], bBear = cnt50 >= 960 && btcC[bi] < (btcP[bi + 1] - btcP[bi + 1 - 1200]) / cnt50;
      const ab = abAt(ts), ab60 = Number.isFinite(ab) && ab >= 60;
      out.push({ sym: co.sym, ci, qv, entryTs: eTs, eIdx, ePx, slF, tpF, maxH, bBear, ab60, okSD: (!Number.isFinite(stChg30) || stChg30 <= 2) && (!Number.isFinite(dvChg5) || dvChg5 <= 3), ...res });
    }
  }
  return out;
}

function simQuick(evs) {
  const ded = new Set(), list = [];
  for (const e of [...evs].sort((a, b) => a.entryTs - b.entryTs || b.qv - a.qv || a.sym.localeCompare(b.sym))) {
    const k = `${e.sym}:${Math.floor(e.entryTs / (6 * HOUR))}`; if (!ded.has(k)) { ded.add(k); list.push(e); }
  }
  const byTs = new Map(); for (const e of list) (byTs.get(e.entryTs) || byTs.set(e.entryTs, []).get(e.entryTs)).push(e);
  for (const cs of byTs.values()) cs.sort((a, b) => b.qv - a.qv || a.sym.localeCompare(b.sym));
  const open = new Map(), rec = [], md = [];
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, pe = 1000, lastD = -1;
  for (let hr = s6Start; hr <= s6End + DAY; hr += HOUR) {
    for (const [sy, o] of [...open]) if (o.exitTs <= hr) { eq += o.not * (o.r / 100); if (o.r > 0) { w++; gw += o.r; } else gl += Math.abs(o.r); n++; open.delete(sy); }
    const cs = byTs.get(hr); if (cs) { while (rec.length && hr - rec[0] > 12 * HOUR) rec.shift(); for (const t of cs) { if (open.has(t.sym) || open.size >= 20 || rec.length >= 8) continue; let um = 0; for (const o of open.values()) um += o.m; const m = Math.min(eq * 0.05, Math.max(0, eq - um)); if (m < 10) continue; open.set(t.sym, { ...t, m, not: m }); rec.push(hr); } }
    let uc = 0, uw = 0; for (const o of open.values()) { const co = COINS[o.ci], f = Math.floor((hr - o.entryTs) / HOUR); if (co && f >= 0 && o.eIdx + f < co.n && f < o.holdH) { uc += o.not * (o.ePx - co.cA[o.eIdx + f]) / o.ePx; uw += o.not * Math.max(-(o.slF + 0.02), (o.ePx - co.hA[o.eIdx + f]) / o.ePx); } }
    const ec = Math.max(0, eq + uc), ew = Math.max(0, eq + uw); if (ec > pk) pk = ec; dd = Math.max(dd, pk > 0 ? (pk - ew) / pk * 100 : 0);
    const dn = dIdx(hr); if (hr <= s6End && dn !== lastD && ((hr / HOUR) % 24 === 23)) { md.push(pe > 0 ? (ec - pe) / pe : 0); pe = ec; lastD = dn; }
  }
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(md) > 0 ? mean(md) / std(md) * Math.sqrt(365) : 0, dsr: dsr(md, 500) * 100, md };
}

console.log('=== PART 1: B_SIMPLE_3 (3-GATE, NO BTC50) 2D holdH × SL/TP PLATEAU (6Y 687c) ===');
for (const hh of [72, 84, 96, 108, 120]) {
  const row = [];
  for (const [sl, tp] of [[0.15, 0.15], [0.20, 0.15], [0.20, 0.20], [0.25, 0.20]]) {
    const r = simQuick(scan(hh, sl, tp).filter((x) => x.ab60 && x.okSD));
    row.push(`${Math.round(sl * 100)}/${Math.round(tp * 100)}:$${Math.round(r.eq)}(SR${r.sr.toFixed(2)},D${r.dd.toFixed(0)})`);
  }
  console.log(`  hold=${String(hh).padStart(3)}h | ${row.join('  ')}`);
}

console.log('\n=== PART 2: EXACT 18M 1m INTRABAR WICK PARITY (SL BEFORE TP, ZERO OOM!) ===');
async function check1m(nm, trades) {
  const groups = new Map();
  for (const t of trades) {
    if (t.entryTs < D2025_07) continue;
    const ym = dkOf(t.entryTs).slice(0, 7);
    const k = `${t.sym}:${ym}`;
    (groups.get(k) || groups.set(k, []).get(k)).push(t);
  }
  let pt = 0, pm = 0, nSl = 0, sN = 0, s1h = 0, s1m = 0, miss = 0;
  for (const [k, list] of groups) {
    const [sym, ym] = k.split(':');
    const m1 = await loadMonth1m(sym, ym);
    if (!m1.length) { miss += list.length; continue; }
    const [yy, mm] = ym.split('-').map(Number);
    const nYm = `${mm === 12 ? yy + 1 : yy}-${String(mm === 12 ? 1 : mm + 1).padStart(2, '0')}`;
    const nd = Date.UTC(mm === 12 ? yy + 1 : yy, mm === 12 ? 0 : mm, 1);
    const allB = list.some((t) => t.entryTs + t.maxH * HOUR >= nd) ? m1.concat(await loadMonth1m(sym, nYm)) : m1;
    const co = COINS[list[0].ci];
    for (const t of list) {
      pt++;
      const ePx = t.ePx, sl = ePx * (1 + t.slF), tp = ePx * (1 - t.tpF), endTs = t.entryTs + t.maxH * HOUR;
      let s = 0, hi = allB.length;
      while (s < hi) { const m = (s + hi) >> 1; if (+allB[m][0] < t.entryTs) s = m + 1; else hi = m; }
      if (s >= allB.length || +allB[s][0] - t.entryTs > 120_000) { miss++; continue; }
      let r1 = null, re1 = 'TIME';
      for (let i = s; i < allB.length; i++) {
        const b = allB[i], bts = +b[0], o = +b[1], h = +b[2], l = +b[3], c = +b[4];
        if (bts >= endTs) break;
        if (h >= sl) { const xp = Math.max(sl, o) * 1.02; r1 = Math.max(-100, (ePx - xp) / ePx * 100 + fSum(co.fp, t.entryTs, bts) * 100 - 0.40); re1 = 'SL'; break; }
        if (l <= tp) { r1 = Math.max(-100, t.tpF * 100 + fSum(co.fp, t.entryTs, bts) * 100 - 0.40); re1 = 'TP'; break; }
        r1 = Math.max(-100, (ePx - c) / ePx * 100 + fSum(co.fp, t.entryTs, bts + 60_000) * 100 - 0.40);
      }
      if (r1 === null) { miss++; continue; }
      pm++; s1h += t.r; s1m += r1;
      if (t.re !== 'SL' && re1 === 'SL') nSl++;
      if (t.re === 'SL' && re1 !== 'SL') sN++;
    }
  }
  console.log(`  1m ${nm.padEnd(28)} | match=${pm}/${pt} (miss=${miss}) | nonSL→SL=${nSl} SL→nonSL=${sN} | avg1h=${(s1h / Math.max(1, pm)).toFixed(2)}% avg1m=${(s1m / Math.max(1, pm)).toFixed(2)}% Δ=${((s1m - s1h) / Math.max(1, pm)).toFixed(2)}%`);
}

const s72 = scan(72, 0.25, 0.20), s96 = scan(96, 0.25, 0.20), s96_2015 = scan(96, 0.20, 0.15);
await check1m('#38 BASE (72h 25/20)', s72.filter((x) => x.bBear && x.ab60 && x.okSD));
await check1m('B_SIMPLE_3 (72h 25/20)', s72.filter((x) => x.ab60 && x.okSD));
await check1m('B_SIMPLE_3 (96h 25/20)', s96.filter((x) => x.ab60 && x.okSD));
await check1m('B_SIMPLE_3 (96h 20/15)', s96_2015.filter((x) => x.ab60 && x.okSD));

// Save daily MTM returns for instant C-34 flagship #28/#29 blend check!
const outMd = {
  b38_72: simQuick(s72.filter((x) => x.bBear && x.ab60 && x.okSD)).md,
  bs3_72: simQuick(s72.filter((x) => x.ab60 && x.okSD)).md,
  bs3_96_2015: simQuick(s96_2015.filter((x) => x.ab60 && x.okSD)).md,
  startDay: BASE_DAY,
};
await fs.writeFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/bs3_md.json', JSON.stringify(outMd));
console.log(`\nSaved scratch/bs3_md.json (${outMd.bs3_72.length} days). Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
