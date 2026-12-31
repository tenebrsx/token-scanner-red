/**
 * PHASE 157 — WALLET A SIGNAL REPAIR & LOSING-SIGNAL AUTOPSY (5.9Y + UNSEEN_224!)
 *
 * Strictly isolated research — ZERO edits to stateMachine.js or ANY live/gainer bot!
 * Answers:
 *   1. Exact feature/bucket autopsy of losing FLIP_SHORT, CAPITULATION_FLIP, STRONG_SHORT
 *      (slDist, zScore, chg24, fundBps, quadrant, conv, flush, breadth, cvd, rsi14, btc24)
 *   2. Individual ablation of every fix uncovered in the live forensic audit:
 *      - SL hard cap (10/12/15/20%: SKIP vs CLAMP)
 *      - Shorting into z < 0 / chg24 < 0 / SHORT_COVERING veto
 *      - Funding sign rules on FS, SS, CAP (+ SS OFF vs SS INVERTED LONG!)
 *      - CAP exit horizon & TP (8h BE vs 24h/48h/72h NO-BE vs TP40)
 *      - CAP flush/crash depth gates (fl>=15/25/40/50%, chg<=-15/-20/-25%)
 *      - convictionScore calibration check (is conv anti-correlated historically too?)
 *   3. Torture-test clean survivors across 4 eras (21-24, H1_25, 25H2_26H1, UNSEEN_224),
 *      1x/2x/3x leverage, 2x fee + 0.35% SL slip, and 5k paired block bootstrap (B=14d)!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const ENTRY_STATES = new Set(['STRONG_LONG', 'CAPITULATION_FLIP', 'FLIP_SHORT', 'STRONG_SHORT']);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { return (await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 })).stdout; } catch { return null; } }
function agg1hFromArr(kl) {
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
function agg1hFromCsv(csv) {
  const mp = new Map(); if (!csv) return [];
  for (const l of csv.split('\n')) {
    if (!l || l.startsWith('open_time')) continue;
    const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0;
    if (!(ts > 0 && c > 0)) continue;
    const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
    if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]);
    else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}
function parseFundArr(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = Array.isArray(e) ? +e[0] : +e.time, r = Array.isArray(e) ? +e[1] : +e.rate; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function parseFundCsv(csv) {
  const seen = new Set(), out = []; if (!csv) return out;
  for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}

function simPath(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH = 8, moveBe = true, useTp1 = true, feePct = 0.12, slSlipPct = 0, fixedTpPct = 0 } = {}) {
  const isS = dir === 'SHORT';
  let sl = sl0, tp1Hit = false, cf = 0, q = fi + 1;
  const fTp = fixedTpPct > 0 ? (isS ? ePx * (1 - fixedTpPct / 100) : ePx * (1 + fixedTpPct / 100)) : 0;
  for (let f = 1; f <= maxH; f++) {
    const br = kl[k + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = (isS ? cf : -cf) * 100;
    if (isS ? h >= sl : l <= sl) {
      const xpRaw = isS ? Math.max(sl, o) : Math.min(sl, o);
      const xp = xpRaw * (isS ? (1 + slSlipPct / 100) : (1 - slSlipPct / 100));
      const rem = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100;
      const t1p = tp1Hit ? (isS ? (ePx - tp1) : (tp1 - ePx)) / ePx * 100 : 0;
      return { r: Math.max(-100, (tp1Hit ? 0.5 * t1p + 0.5 * rem : rem) + fAcc - feePct), re: tp1Hit ? 'BE' : 'SL', exitTs: bts, ageH: f };
    }
    if (fTp > 0 && (isS ? l <= fTp : h >= fTp)) {
      return { r: fixedTpPct + fAcc - feePct, re: 'TP', exitTs: bts, ageH: f };
    }
    if (fTp === 0) {
      const hit1 = useTp1 && !tp1Hit && (isS ? l <= tp1 : h >= tp1);
      const hit2 = isS ? l <= tp2 : h >= tp2;
      if (hit1) { tp1Hit = true; if (moveBe) sl = ePx; }
      if (hit2) {
        const t2p = (isS ? (ePx - tp2) : (tp2 - ePx)) / ePx * 100;
        const t1p = tp1Hit && useTp1 ? (isS ? (ePx - tp1) : (tp1 - ePx)) / ePx * 100 : t2p;
        return { r: (useTp1 ? 0.5 * t1p + 0.5 * t2p : t2p) + fAcc - feePct, re: 'TP2', exitTs: bts, ageH: f };
      }
    }
    if (f === maxH) {
      const curR = (isS ? (ePx - c) : (c - ePx)) / ePx * 100;
      const t1p = tp1Hit && useTp1 && fTp === 0 ? (isS ? (ePx - tp1) : (tp1 - ePx)) / ePx * 100 : curR;
      return { r: Math.max(-100, (tp1Hit && useTp1 && fTp === 0 ? 0.5 * t1p + 0.5 * curR : curR) + fAcc - feePct), re: 'TIME', exitTs: bts, ageH: f };
    }
  }
  return null;
}

async function extractEra(ld, btcM, era) {
  const fC = new Map(), gC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) {
    const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100;
    tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1);
  }
  const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
  const brAt = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50);
  const trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1);
    for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 72; k < kl.length - 74; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg24 = (cl - r24) / r24 * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg24) < 6 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
      const btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2;
      const vr = pv > 0 ? (rv - pv) / pv : 0;
      const ev = evaluateToken({
        symbol: sym, exchange: 'BT', price: cl, change24hPct: chg24, quoteVolume24h: qv,
        candles: slc, fundingRate: fr, oiChangePct: 0,
        oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15,
        spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg24 <= -14 && vr > 0.8,
        hasOnChainData: false, btcRelativeStrengthPct: chg24 - btc24,
        pumpAgeLegs: chg24 > 55 ? 3 : chg24 > 25 ? 2 : 1,
      });
      const code = ev.state?.code;
      if (!ENTRY_STATES.has(code) || !ev.tradePlan?.stopLoss || !ev.tradePlan?.tp1 || !ev.tradePlan?.tp2) continue;
      if (ts - (last[code] || 0) < HOUR) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const dir = ev.tradePlan.direction, isS = dir === 'SHORT';
      const sl0 = ev.tradePlan.stopLoss, tp1 = ev.tradePlan.tp1, tp2 = ev.tradePlan.tp2;
      const slDist = Math.abs(ePx - sl0) / ePx * 100;
      if (!(slDist >= 0.8 && slDist <= 60)) continue;
      if (isS ? !(sl0 > ePx && tp1 < ePx && tp2 < tp1) : !(sl0 < ePx && tp1 > ePx && tp2 > tp1)) continue;
      const slC12 = isS ? Math.min(sl0, ePx * 1.12) : Math.max(sl0, ePx * 0.88);
      const slC15 = isS ? Math.min(sl0, ePx * 1.15) : Math.max(sl0, ePx * 0.85);
      const atrPct = (ev.metrics?.volRegime?.atr || ePx * 0.02) / ePx * 100;
      const slW4 = isS ? ePx * (1 + Math.min(0.50, Math.max(0.02, atrPct * 4 / 100))) : ePx * (1 - Math.min(0.50, Math.max(0.02, atrPct * 4 / 100)));

      const e8 = simPath(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH: 8, moveBe: true });
      if (!e8) continue;
      const e8C12 = simPath(kl, fl, k, fi, ts, ePx, dir, slC12, tp1, tp2, { maxH: 8, moveBe: true });
      const e8C15 = simPath(kl, fl, k, fi, ts, ePx, dir, slC15, tp1, tp2, { maxH: 8, moveBe: true });
      const e24 = simPath(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH: 24, moveBe: false });
      const e24T = simPath(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH: 24, moveBe: false, feePct: 0.24, slSlipPct: 0.35 });
      const e24C12 = simPath(kl, fl, k, fi, ts, ePx, dir, slC12, tp1, tp2, { maxH: 24, moveBe: false });
      const e48 = simPath(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH: 48, moveBe: false });
      const e48W4 = simPath(kl, fl, k, fi, ts, ePx, dir, slW4, tp1, tp2, { maxH: 48, moveBe: false, fixedTpPct: 40 });
      const e48W4T = simPath(kl, fl, k, fi, ts, ePx, dir, slW4, tp1, tp2, { maxH: 48, moveBe: false, fixedTpPct: 40, feePct: 0.24, slSlipPct: 0.35 });
      const e48W4NoTp = simPath(kl, fl, k, fi, ts, ePx, dir, slW4, tp1, tp2, { maxH: 48, moveBe: false, fixedTpPct: 200 });
      const e72W4 = simPath(kl, fl, k, fi, ts, ePx, dir, slW4, tp1, tp2, { maxH: 72, moveBe: false, fixedTpPct: 40 });
      const ssInv8 = code === 'STRONG_SHORT' ? simPath(kl, fl, k, fi, ts, ePx, 'LONG', ePx * 0.85, ePx * 1.10, ePx * 1.25, { maxH: 8, moveBe: false, useTp1: false }) : null;
      const ssInv48 = code === 'STRONG_SHORT' ? simPath(kl, fl, k, fi, ts, ePx, 'LONG', ePx * (1 - Math.min(0.50, Math.max(0.02, atrPct * 4 / 100))), ePx * 1.20, ePx * 1.40, { maxH: 48, moveBe: false, fixedTpPct: 40 }) : null;

      trs.push({
        era, sym, ts, code, dir, slDist, atrPct, chg24, qv, btc24,
        fundBps: fr * 10000, z: ev.metrics?.zScore ?? 0, rsi: ev.metrics?.rsi14 ?? 50,
        cvd, vr, conv: ev.convictionScore ?? 50, quad: ev.quadrant?.code || '?',
        fl: flAt(ts), br: brAt(ts),
        e8, e8C12, e8C15, e24, e24T, e24C12, e48, e48W4, e48W4T, e48W4NoTp, e72W4, ssInv8, ssInv48,
      });
    }
  }
  return trs;
}

const t0 = Date.now();
console.log('Loading 4 eras (2021-01 -> 2026-11, incl. UNSEEN_224)...');
async function load21() {
  const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding');
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();
  const ld = [];
  for (let i = 0; i < syms.length; i += 24) {
    const ch = await Promise.all(syms.slice(i, i + 24).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 200 && Array.isArray(fl) ? { sym, kl: kl.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5] || 0, +r[6] || (+r[5] * +r[4]) || 0]), fl: parseFundArr(fl) } : null; }));
    for (const c of ch) if (c) ld.push(c);
  }
  return extractEra(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]])), '21-24');
}
async function loadH1() {
  const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
  const sm = new Map();
  for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } }
  const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort();
  const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1hFromCsv(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]);
  const ld = [];
  for (let i = 0; i < syms.length; i += 12) {
    const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1hFromCsv(kc)) bm.set(r[0], r); fl.push(...parseFundCsv(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 200 ? { sym, kl, fl } : null; }));
    for (const c of ch) if (c) ld.push(c);
  }
  return extractEra(ld, btcM, 'H1_25');
}
async function loadH226() {
  const d1 = path.join(CACHE, 'token_scanner_2025_h2/klines15m'), d2 = path.join(CACHE, 'token_scanner_2026_h1/klines15m'), fDir = path.join(CACHE, 'mega_7y/funding');
  const syms = [...new Set([...(await fs.readdir(d1)), ...(await fs.readdir(d2))].filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)))].sort();
  const ld = [];
  for (let i = 0; i < syms.length; i += 20) {
    const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => { const [a1, a2, rf] = await Promise.all([readJson(path.join(d1, `${sym}.json`)), readJson(path.join(d2, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); const comb = [...(Array.isArray(a1) ? a1 : []), ...(Array.isArray(a2) ? a2 : [])]; return comb.length >= 800 ? { sym, kl: agg1hFromArr(comb), fl: parseFundArr(rf) } : null; }));
    for (const c of ch) if (c) ld.push(c);
  }
  const btc = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]]));
  return { trs: await extractEra(ld, btc, '25H2_26H1'), btc };
}
async function loadUnseen(btcFb) {
  const kDir = path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), fDir = path.join(CACHE, 'unseen_2025_2026_listings/funding'), mFDir = path.join(CACHE, 'mega_7y/funding');
  const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();
  const btcM = new Map(btcFb), bm = await readJson(path.join(CACHE, 'mega_7y/1d/BTCUSDT.json'));
  if (Array.isArray(bm)) for (const r of bm) { const d0 = Math.floor(+r[0] / DAY) * DAY; for (let h = 0; h < 24; h++) if (!btcM.has(d0 + h * HOUR)) btcM.set(d0 + h * HOUR, +r[4]); }
  const ld = [];
  for (let i = 0; i < syms.length; i += 24) {
    const ch = await Promise.all(syms.slice(i, i + 24).map(async (sym) => { const [kl, uf, mf] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`)), readJson(path.join(mFDir, `${sym}.json`))]); if (!Array.isArray(kl) || kl.length < 180) return null; return { sym, kl: kl.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5] || 0, +r[6] || +r[5] * +r[4] || 0]), fl: parseFundArr(Array.isArray(uf) && uf.length ? uf : mf) }; }));
    for (const c of ch) if (c) ld.push(c);
  }
  return extractEra(ld, btcM, 'UNSEEN_224');
}

const t21 = await load21(), tH1 = await loadH1(), { trs: t25, btc } = await loadH226(), tUn = await loadUnseen(btc);
const all = [...t21, ...tH1, ...t25, ...tUn].sort((a, b) => a.ts - b.ts);
console.log(`Loaded ${all.length} raw cands (${((Date.now() - t0) / 1000).toFixed(1)}s): 21-24=${t21.length} H1=${tH1.length} 25-26=${t25.length} UN=${tUn.length}`);

// === PART 1: FEATURE BUCKET AUTOPSY (WHY EACH SIGNAL WINS OR LOSES!) ===
function bucketAutopsy(title, arr, exKey, fn, buckets) {
  console.log(`\n  [${title}]`);
  for (const [lbl, pred] of buckets) {
    const sub = arr.filter((t) => pred(fn(t), t));
    if (sub.length < 10) { console.log(`    ${lbl.padEnd(22)} n=${String(sub.length).padStart(4)} (too few)`); continue; }
    const rs = sub.map((t) => t[exKey].r);
    const w = rs.filter((r) => r > 0).length, gw = rs.filter((r) => r > 0).reduce((s, x) => s + x, 0), gl = Math.abs(rs.filter((r) => r <= 0).reduce((s, x) => s + x, 0));
    const slP = sub.filter((t) => t[exKey].re === 'SL').length / sub.length * 100;
    console.log(`    ${lbl.padEnd(22)} n=${String(sub.length).padStart(4)} | WR:${(w / sub.length * 100).toFixed(1)}% PF:${(gl ? gw / gl : 99).toFixed(2)} avg:${(mean(rs) >= 0 ? '+' : '') + mean(rs).toFixed(2)}% SL:${slP.toFixed(1)}%`);
  }
}

console.log('\n=== PART 1: SIGNAL AUTOPSY (UNWEIGHTED, EXACT e8 & e24 NO-BE) ===');
const fsA = all.filter((t) => t.code === 'FLIP_SHORT');
const ssA = all.filter((t) => t.code === 'STRONG_SHORT');
const capA = all.filter((t) => t.code === 'CAPITULATION_FLIP');
bucketAutopsy('FLIP_SHORT (e8) by slDist', fsA, 'e8', (t) => t.slDist, [['<4%', (v) => v < 4], ['4-8%', (v) => v >= 4 && v < 8], ['8-12%', (v) => v >= 8 && v < 12], ['12-20%', (v) => v >= 12 && v < 20], ['>=20%', (v) => v >= 20]]);
bucketAutopsy('FLIP_SHORT (e8) by fundBps', fsA, 'e8', (t) => t.fundBps, [['< -10bp', (v) => v < -10], ['-10..0bp', (v) => v >= -10 && v < 0], ['0..+1bp', (v) => v >= 0 && v < 1], ['>= +1bp', (v) => v >= 1]]);
bucketAutopsy('FLIP_SHORT (e8) by zScore', fsA, 'e8', (t) => t.z, [['z < -1', (v) => v < -1], ['-1..0', (v) => v >= -1 && v < 0], ['0..+1', (v) => v >= 0 && v < 1], ['>= +1', (v) => v >= 1]]);
bucketAutopsy('FLIP_SHORT (e8) by conv', fsA, 'e8', (t) => t.conv, [['<65', (v) => v < 65], ['65-72', (v) => v >= 65 && v < 72], ['72-78', (v) => v >= 72 && v < 78], ['>=78', (v) => v >= 78]]);
bucketAutopsy('FLIP_SHORT (e8) by quadrant', fsA, 'e8', (t) => t.quad, [['LONG_FLUSH', (v) => v === 'LONG_FLUSH'], ['SHORT_COVERING', (v) => v === 'SHORT_COVERING'], ['NEUTRAL_CHOP', (v) => v === 'NEUTRAL_CHOP'], ['OTHER', (v) => !['LONG_FLUSH', 'SHORT_COVERING', 'NEUTRAL_CHOP'].includes(v)]]);

bucketAutopsy('STRONG_SHORT (e8) by slDist', ssA, 'e8', (t) => t.slDist, [['<6%', (v) => v < 6], ['6-12%', (v) => v >= 6 && v < 12], ['>=12%', (v) => v >= 12]]);
bucketAutopsy('STRONG_SHORT (e8) by fundBps', ssA, 'e8', (t) => t.fundBps, [['< 0bp', (v) => v < 0], ['0..+1bp', (v) => v >= 0 && v < 1], ['>= +1bp', (v) => v >= 1]]);
bucketAutopsy('STRONG_SHORT (e8) by zScore', ssA, 'e8', (t) => t.z, [['z < 0', (v) => v < 0], ['z >= 0', (v) => v >= 0]]);
bucketAutopsy('STRONG_SHORT (e8) by chg24', ssA, 'e8', (t) => t.chg24, [['< 0%', (v) => v < 0], ['0..+15%', (v) => v >= 0 && v < 15], ['>= +15%', (v) => v >= 15]]);
console.log('  [STRONG_SHORT INVERTED -> LONG]');
for (const [nm, fn] of [['INV 8h (SL15/TP25)', (t) => t.ssInv8], ['INV 48h (4ATR/TP40)', (t) => t.ssInv48]]) {
  const rs = ssA.map((t) => fn(t)?.r).filter(Number.isFinite);
  const w = rs.filter((r) => r > 0).length, gw = rs.filter((r) => r > 0).reduce((s, x) => s + x, 0), gl = Math.abs(rs.filter((r) => r <= 0).reduce((s, x) => s + x, 0));
  console.log(`    ${nm.padEnd(22)} n=${rs.length} | WR:${(w / rs.length * 100).toFixed(1)}% PF:${(gl ? gw / gl : 99).toFixed(2)} avg:${(mean(rs) >= 0 ? '+' : '') + mean(rs).toFixed(2)}%`);
}
bucketAutopsy('CAP (e24 NO-BE) by flush%', capA, 'e24', (t) => t.fl, [['fl<15%', (v) => v < 15], ['15-30%', (v) => v >= 15 && v < 30], ['30-50%', (v) => v >= 30 && v < 50], ['>=50%', (v) => v >= 50]]);
bucketAutopsy('CAP (e24 NO-BE) by chg24', capA, 'e24', (t) => t.chg24, [['<-30%', (v) => v < -30], ['-30..-20%', (v) => v >= -30 && v < -20], ['-20..-14%', (v) => v >= -20 && v < -14], ['>-14%', (v) => v >= -14]]);
bucketAutopsy('CAP (e24 NO-BE) by fundBps', capA, 'e24', (t) => t.fundBps, [['<-20bp', (v) => v < -20], ['-20..-5bp', (v) => v >= -20 && v < -5], ['-5..0bp', (v) => v >= -5 && v < 0], ['>=0bp', (v) => v >= 0]]);
bucketAutopsy('CAP (e24 NO-BE) by slDist', capA, 'e24', (t) => t.slDist, [['<6%', (v) => v < 6], ['6-12%', (v) => v >= 6 && v < 12], ['12-18%', (v) => v >= 12 && v < 18], ['>=18%', (v) => v >= 18]]);
bucketAutopsy('CAP (e24 NO-BE) by conv', capA, 'e24', (t) => t.conv, [['<72', (v) => v < 72], ['72-78', (v) => v >= 72 && v < 78], ['>=78', (v) => v >= 78]]);

// === PART 2: PORTFOLIO SIMULATOR (COMP, 1-OPEN-PER-SYM, CALENDAR-DAY SHARPE!) ===
function sim(list, exFn, { filterFn = null, leverage = 3, slotFrac = 0.10, maxConcurrent = 10, cdH = 0 } = {}) {
  const open = new Map(), arr = [], cd = new Map(), daily = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, ruined = false;
  const rsT = [];
  const fl = (ts) => {
    for (let i = arr.length - 1; i >= 0; i--) if (arr[i].exitTs <= ts) {
      const o = arr[i], pnl = o.not * (o.r / 100), prev = eq;
      eq += pnl; if (eq <= 50) { eq = Math.max(0, eq); ruined = true; }
      if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100);
      const dk = new Date(o.exitTs).toISOString().slice(0, 10);
      daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev));
      if (o.r > 0) { w++; gw += o.r; } else gl += Math.abs(o.r);
      n++; rsT.push(o.r); open.delete(o.sym); if (cdH > 0) cd.set(o.sym, o.exitTs + cdH * HOUR); arr.splice(i, 1);
    }
  };
  for (const t of list) {
    fl(t.ts);
    if (ruined || open.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || arr.length >= maxConcurrent) continue;
    if (filterFn && !filterFn(t)) continue;
    const ex = exFn(t); if (!ex) continue;
    const m = Math.min(eq * slotFrac, Math.max(0, eq - arr.reduce((s, o) => s + o.m, 0)));
    if (m < 10) continue;
    const o = { sym: t.sym, ...ex, m, not: m * leverage };
    open.set(t.sym, o); arr.push(o);
  }
  fl(Infinity);
  const d0 = list.length ? Math.floor(list[0].ts / DAY) * DAY : 0, d1 = list.length ? Math.floor(list[list.length - 1].ts / DAY) * DAY : 0;
  const drs = []; for (let d = d0; d <= d1; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  const sr = std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, avg: n ? mean(rsT) : 0, eq, dd, sr, ruined, drs };
}
const line = (nm, r) => console.log(`  ${nm.padEnd(40)} | n=${String(r.n).padStart(4)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} avg:${(r.avg >= 0 ? '+' : '') + r.avg.toFixed(2)}% | $${r.eq.toFixed(0).padStart(7)} DD:${r.dd.toFixed(1).padStart(4)}% SR:${r.sr.toFixed(2).padStart(5)}${r.ruined ? ' RUIN' : ''}`);

console.log('\n=== PART 2: ABLATION OF LIVE-AUTOPSY FIXES ON VANILLA (3x comp 10%, max10, FULL 5.9Y) ===');
const base = sim(all, (t) => t.e8);
line('V0. VANILLA BASE (8h TP1->BE)', base);
line('V1. +Skip slDist > 12%', sim(all, (t) => t.e8, { filterFn: (t) => t.slDist <= 12 }));
line('V2. +Skip slDist > 15%', sim(all, (t) => t.e8, { filterFn: (t) => t.slDist <= 15 }));
line('V3. +CLAMP SL <= 12% (keep trades)', sim(all, (t) => t.e8C12));
line('V4. +CLAMP SL <= 15% (keep trades)', sim(all, (t) => t.e8C15));
line('V5. +Veto short in SHORT_COVERING', sim(all, (t) => t.e8, { filterFn: (t) => t.dir !== 'SHORT' || t.quad !== 'SHORT_COVERING' }));
line('V6. +Veto short when z < 0', sim(all, (t) => t.e8, { filterFn: (t) => t.dir !== 'SHORT' || t.z >= 0 }));
line('V7. +Drop STRONG_SHORT (FS+CAP)', sim(all, (t) => t.e8, { filterFn: (t) => t.code !== 'STRONG_SHORT' }));
line('V8. +SS fund>=+1bp only', sim(all, (t) => t.e8, { filterFn: (t) => t.code !== 'STRONG_SHORT' || t.fundBps >= 1 }));
line('V9. +SS INVERTED LONG (8h)', sim(all, (t) => (t.code === 'STRONG_SHORT' ? t.ssInv8 : t.e8)));
line('V10. +FS fund<0 only', sim(all, (t) => t.e8, { filterFn: (t) => t.code !== 'FLIP_SHORT' || t.fundBps < 0 }));
line('V11. CLEAN COMBO 8h (noSC+noSS+SL<=15)', sim(all, (t) => t.e8C15, { filterFn: (t) => t.code !== 'STRONG_SHORT' && (t.dir !== 'SHORT' || t.quad !== 'SHORT_COVERING') }));
line('V12. CLEAN+FS(f<0) 8h', sim(all, (t) => t.e8C15, { filterFn: (t) => t.code !== 'STRONG_SHORT' && (t.code !== 'FLIP_SHORT' || t.fundBps < 0) }));
line('V13. CLEAN+FS(f<0)+24h NO-BE', sim(all, (t) => t.e24C12, { filterFn: (t) => t.code !== 'STRONG_SHORT' && (t.code !== 'FLIP_SHORT' || t.fundBps < 0) }));

console.log('\n=== PART 3: FOCUSED CAPITULATION_FLIP SNIPER (24h/48h/72h NO-BE vs 4ATR/TP40, 3x & 2x!) ===');
const capOnly = all.filter((t) => t.code === 'CAPITULATION_FLIP');
for (const [nm, fn, fFn, lev, sf, mx] of [
  ['C0. CAP 24h NO-BE (3x, all)', (t) => t.e24, null, 3, 0.10, 10],
  ['C1. CAP 24h NO-BE TORTURE 2x+sl', (t) => t.e24T, null, 3, 0.10, 10],
  ['C2. CAP 24h NO-BE SL<=12% (3x)', (t) => t.e24C12, null, 3, 0.10, 10],
  ['C3. CAP 48h NO-BE (3x, all)', (t) => t.e48, null, 3, 0.10, 10],
  ['C4. CAP 48h 4ATR/TP40 (1x, all)', (t) => t.e48W4, null, 1, 0.10, 10],
  ['C5. CAP 48h 4ATR/TP40 (2x, all)', (t) => t.e48W4, null, 2, 0.10, 10],
  ['C6. CAP 48h 4ATR/TP40 (3x, all)', (t) => t.e48W4, null, 3, 0.10, 10],
  ['C7. CAP 48h 4ATR/TP40 TORTURE (2x)', (t) => t.e48W4T, null, 2, 0.10, 10],
  ['C8. CAP 48h 4ATR NO-TP (2x)', (t) => t.e48W4NoTp, null, 2, 0.10, 10],
  ['C9. CAP 72h 4ATR/TP40 (2x)', (t) => t.e72W4, null, 2, 0.10, 10],
  ['C10. CAP fl>=25% 48h/TP40 (2x)', (t) => t.e48W4, (t) => t.fl >= 25, 2, 0.10, 10],
  ['C11. CAP fl>=40% 48h/TP40 (2x)', (t) => t.e48W4, (t) => t.fl >= 40, 2, 0.10, 10],
  ['C12. CAP fl>=50%&chg<=-20 (2x)', (t) => t.e48W4, (t) => t.fl >= 50 && t.chg24 <= -20, 2, 0.10, 10],
  ['C13. CAP fl>=50%&chg<=-20 (3x)', (t) => t.e48W4, (t) => t.fl >= 50 && t.chg24 <= -20, 3, 0.10, 10],
  ['C14. CAP+FS(f<0) 48h/4ATR/TP40 (2x)', (t) => t.e48W4, (t) => t.code === 'CAPITULATION_FLIP' || (t.code === 'FLIP_SHORT' && t.fundBps < 0), 2, 0.10, 10],
]) {
  const lst = nm.includes('+FS') ? all : capOnly;
  line(nm, sim(lst, fn, { filterFn: fFn, leverage: lev, slotFrac: sf, maxConcurrent: mx, cdH: 24 }));
}

console.log('\n=== PART 4: 4-ERA CONSISTENCY CHECK ON TOP SURVIVORS (2x & 3x) ===');
for (const [nm, lst, fn, fFn, lev] of [
  ['V12 CLEAN+FS(f<0) 8h (3x)', all, (t) => t.e8C15, (t) => t.code !== 'STRONG_SHORT' && (t.code !== 'FLIP_SHORT' || t.fundBps < 0), 3],
  ['C5 CAP 48h 4ATR/TP40 (2x)', capOnly, (t) => t.e48W4, null, 2],
  ['C10 CAP fl>=25% 48h/TP40 (2x)', capOnly, (t) => t.e48W4, (t) => t.fl >= 25, 2],
  ['C12 CAP fl>=50%&chg<=-20 (2x)', capOnly, (t) => t.e48W4, (t) => t.fl >= 50 && t.chg24 <= -20, 2],
  ['C14 CAP+FS(f<0) 48h/TP40 (2x)', all, (t) => t.e48W4, (t) => t.code === 'CAPITULATION_FLIP' || (t.code === 'FLIP_SHORT' && t.fundBps < 0), 2],
]) {
  console.log(`  -- ${nm} --`);
  for (const er of ['21-24', 'H1_25', '25H2_26H1', 'UNSEEN_224']) {
    line(`    ${er}`, sim(lst.filter((t) => t.era === er), fn, { filterFn: fFn, leverage: lev, cdH: 24 }));
  }
}

// 5k paired block bootstrap (B=14d) vs Vanilla E0
let seed = 157157; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function boot(lbl, ra, rb) {
  let wE = 0, wS = 0; const N = ra.length, B = 14;
  for (let p = 0; p < 5000; p++) {
    let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0;
    for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { const a = ra[(i0 + j) % N], b = rb[(i0 + j) % N]; ea *= Math.max(0.01, 1 + a); eb *= Math.max(0.01, 1 + b); sa += a; s2a += a * a; sb += b; s2b += b * b; } }
    if (ea > eb) wE++;
    if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wS++;
  }
  console.log(`  Boot (5k, B=14d) ${lbl.padEnd(36)}: P(Eq)=${(wE / 50).toFixed(1)}%  P(SR)=${(wS / 50).toFixed(1)}%`);
}
console.log('\n=== PART 5: 5,000-PATH PAIRED BLOCK BOOTSTRAP vs VANILLA E0 (3x) ===');
boot('V12 CLEAN+FS(f<0) 8h vs E0', sim(all, (t) => t.e8C15, { filterFn: (t) => t.code !== 'STRONG_SHORT' && (t.code !== 'FLIP_SHORT' || t.fundBps < 0) }).drs, base.drs);
boot('C5 CAP 48h/TP40 (2x) vs E0', sim(capOnly, (t) => t.e48W4, { leverage: 2, cdH: 24 }).drs, base.drs);
boot('C10 CAP fl>=25% (2x) vs E0', sim(capOnly, (t) => t.e48W4, { filterFn: (t) => t.fl >= 25, leverage: 2, cdH: 24 }).drs, base.drs);
boot('C12 CAP fl>=50%&chg<=-20 (2x) vs E0', sim(capOnly, (t) => t.e48W4, { filterFn: (t) => t.fl >= 50 && t.chg24 <= -20, leverage: 2, cdH: 24 }).drs, base.drs);
boot('C14 CAP+FS(f<0) (2x) vs E0', sim(all, (t) => t.e48W4, { filterFn: (t) => t.code === 'CAPITULATION_FLIP' || (t.code === 'FLIP_SHORT' && t.fundBps < 0), leverage: 2, cdH: 24 }).drs, base.drs);
console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
