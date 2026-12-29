/**
 * PHASE 156 — VANILLA WALLET A (ALL 4 STATES, 8h, TP1->BE, 3x) "COMPUTERIZED BRAIN" TORTURE LAB
 *
 * ZERO cheating, ZERO lookahead, ZERO edits to live bots:
 *   - 5.9Y (2021-01 -> 2026-11) zero-survivorship universe:
 *       Era 1: archive_2021_2024_1h (395 coins)
 *       Era 2: blind_q1_2025 + blind_q2_2025 (15m -> 1h)
 *       Era 3: token_scanner_2025_h2 + 2026_h1 (15m -> 1h)
 *       Era 4: unseen_2025_2026_listings (224 brand-new listings, 1h!)
 *   - Exact evaluateToken() states & tradePlan (SL, TP1, TP2, direction) — ALL 4 states:
 *       STRONG_LONG, CAPITULATION_FLIP, FLIP_SHORT, STRONG_SHORT
 *   - SL ALWAYS checked BEFORE TP1/TP2; real funding accrued; 0.12% RT fee (+2x/slip torture!)
 *   - Strictly CAUSAL online learning (Brain A: Ridge-SGD E[R]; Brain B: Logistic-SGD P(HARD_SL);
 *     Brain C: scale-free 8h/24h MonV2 trained ONLY on 2021-2024; Brain D: per-coin memory)
 *   - Every model updates ONLY after a trade exits (exitTs <= t)!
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
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { return (await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 })).stdout; } catch { return null; } }
function agg1hFromArr(kl) {
  const mp = new Map();
  for (const r of kl) {
    const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[7] || (+r[6] || v * c);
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
  const seen = new Set(), out = [];
  if (!Array.isArray(arr)) return out;
  for (const e of arr) {
    const t = Array.isArray(e) ? +e[0] : +e.time, r = Array.isArray(e) ? +e[1] : +e.rate;
    if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue;
    seen.add(t); out.push({ t, r });
  }
  return out.sort((a, b) => a.t - b.t);
}
function parseFundCsv(csv) {
  const seen = new Set(), out = []; if (!csv) return out;
  for (const l of csv.split('\n')) {
    if (!l || l.startsWith('calc_time')) continue;
    const p = l.split(','), t = +p[0], r = +p[2];
    if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue;
    seen.add(t); out.push({ t, r });
  }
  return out.sort((a, b) => a.t - b.t);
}

// Simulate one exact exit path on 1h bars [k+1 .. k+maxH] (SL ALWAYS checked BEFORE TP1/TP2!)
function simExit(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH = 8, moveBe = true, useTp1 = true, feePct = 0.12, slSlipPct = 0, keepSnaps = false, flAt, brAt } = {}) {
  const isS = dir === 'SHORT';
  const slDist0 = Math.abs(ePx - sl0) / ePx * 100;
  let sl = sl0, tp1Hit = false, mfe = 0, mae = 0, cf = 0, q = fi + 1;
  const snaps = keepSnaps ? [] : null;
  for (let f = 1; f <= maxH; f++) {
    const br = kl[k + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100;
    const adv = isS ? (h - ePx) / ePx * 100 : (ePx - l) / ePx * 100;
    if (fav > mfe) mfe = fav;
    if (adv > mae) mae = adv;
    const fAcc = (isS ? cf : -cf) * 100;
    // 1. Check SL FIRST (pessimistic intrabar ordering!)
    const slHit = isS ? h >= sl : l <= sl;
    if (slHit) {
      const xpRaw = isS ? Math.max(sl, o) : Math.min(sl, o);
      const xp = xpRaw * (isS ? (1 + slSlipPct / 100) : (1 - slSlipPct / 100));
      const remPnl = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100;
      const tp1Pnl = tp1Hit ? (isS ? (ePx - tp1) : (tp1 - ePx)) / ePx * 100 : 0;
      const gross = tp1Hit ? 0.5 * tp1Pnl + 0.5 * remPnl : remPnl;
      return { r: Math.max(-100, gross + fAcc - feePct), gross, fAcc, fee: feePct, re: tp1Hit ? 'BE_STOP' : 'HARD_SL', exitTs: bts, ageH: f, snaps };
    }
    // 2. Check TP2 (if TP1 hit or crossing both in same bar!)
    const hit1 = useTp1 && !tp1Hit && (isS ? l <= tp1 : h >= tp1);
    const hit2 = isS ? l <= tp2 : h >= tp2;
    if (hit1) { tp1Hit = true; if (moveBe) sl = ePx; }
    if (hit2) {
      const tp2Pnl = (isS ? (ePx - tp2) : (tp2 - ePx)) / ePx * 100;
      const tp1Pnl = tp1Hit && useTp1 ? (isS ? (ePx - tp1) : (tp1 - ePx)) / ePx * 100 : tp2Pnl;
      const gross = useTp1 ? 0.5 * tp1Pnl + 0.5 * tp2Pnl : tp2Pnl;
      return { r: gross + fAcc - feePct, gross, fAcc, fee: feePct, re: 'TP2_HIT', exitTs: bts, ageH: f, snaps };
    }
    const curR = (isS ? (ePx - c) : (c - ePx)) / ePx * 100;
    const tp1PnlNow = tp1Hit && useTp1 ? (isS ? (ePx - tp1) : (tp1 - ePx)) / ePx * 100 : curR;
    const mtmR = (tp1Hit && useTp1 ? 0.5 * tp1PnlNow + 0.5 * curR : curR) + fAcc - feePct * 0.5;
    if (keepSnaps) {
      const slL = Math.max(0, (isS ? (sl - c) : (c - sl)) / ePx * 100);
      snaps.push([f, curR, mtmR, mfe, tp1Hit ? 1 : 0, clamp(slL / Math.max(1, slDist0), 0, 1.5), flAt(bts), brAt(bts), bts]);
    }
    if (f === maxH) {
      const gross = tp1Hit && useTp1 ? 0.5 * tp1PnlNow + 0.5 * curR : curR;
      return { r: Math.max(-100, gross + fAcc - feePct), gross, fAcc, fee: feePct, re: 'TIME_EXIT', exitTs: bts, ageH: f, snaps };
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
    let fi = 0; const lastBySymState = {};
    for (let k = 72; k < kl.length - 50; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4], r72 = +kl[k - 72][4];
      if (!(cl > 0 && r24 > 0 && r72 > 0)) continue;
      const chg24 = (cl - r24) / r24 * 100, qv = qvP[k + 1] - qvP[k + 1 - 24];
      if (Math.abs(chg24) < 6 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = [];
      for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcM.get(ts) || 0, b1 = btcM.get(ts - HOUR) || 0, b24 = btcM.get(ts - DAY) || 0;
      const btc1h = bn > 0 && b1 > 0 ? (bn - b1) / b1 * 100 : 0;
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
      if (ts - (lastBySymState[code] || 0) < HOUR) continue;
      lastBySymState[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const dir = ev.tradePlan.direction, isS = dir === 'SHORT';
      const sl0 = ev.tradePlan.stopLoss, tp1 = ev.tradePlan.tp1, tp2 = ev.tradePlan.tp2;
      const slDist = Math.abs(ePx - sl0) / ePx * 100;
      const tp1Dist = Math.abs(tp1 - ePx) / ePx * 100;
      const tp2Dist = Math.abs(tp2 - ePx) / ePx * 100;
      if (!(slDist >= 0.8 && slDist <= 60 && tp1Dist >= 0.3 && tp2Dist > tp1Dist)) continue;
      // Sanity: ensure SL & TP are on valid sides of next-bar open!
      if (isS ? !(sl0 > ePx && tp1 < ePx && tp2 < tp1) : !(sl0 < ePx && tp1 > ePx && tp2 > tp1)) continue;

      const e8 = simExit(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH: 8, moveBe: true, useTp1: true, keepSnaps: true, flAt, brAt });
      if (!e8) continue;
      const e8T = simExit(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH: 8, moveBe: true, useTp1: true, feePct: 0.24, slSlipPct: 0.35 });
      const e8NoBe = simExit(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH: 8, moveBe: false, useTp1: true });
      const e8NoTp1 = simExit(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH: 8, moveBe: false, useTp1: false });
      const e24Be = simExit(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH: 24, moveBe: true, useTp1: true, keepSnaps: true, flAt, brAt });
      const e24NoBe = simExit(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH: 24, moveBe: false, useTp1: true });
      const e24NoBeT = simExit(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH: 24, moveBe: false, useTp1: true, feePct: 0.24, slSlipPct: 0.35 });
      const e48NoBe = simExit(kl, fl, k, fi, ts, ePx, dir, sl0, tp1, tp2, { maxH: 48, moveBe: false, useTp1: true });
      const chg72 = (cl - r72) / r72 * 100;
      const sSign = isS ? -1 : 1;
      const x = [
        clamp((ev.convictionScore || 50) / 100 - 0.5, -0.5, 0.5) * 2,
        clamp(slDist / 15 - 0.5, -1, 3),
        clamp(tp1Dist / Math.max(1, slDist) - 0.7, -1, 3),
        clamp(tp2Dist / Math.max(1, slDist) - 1.4, -1, 3),
        clamp(chg24 / 20, -3, 3),
        clamp(sSign * chg24 / 20, -3, 3),
        clamp(sSign * chg72 / 35, -3, 3),
        clamp((Math.log10(Math.max(1e6, qv)) - 7.5) / 1.0, -2, 3),
        clamp((fr * 10000) / 10, -3, 3),
        clamp((sSign * fr * 10000) / 10, -3, 3),
        clamp(cvd / 40, -2.5, 2.5),
        clamp((sSign * cvd) / 40, -2.5, 2.5),
        clamp(vr, -1, 3),
        clamp(btc1h / 2.5, -3, 3),
        clamp((sSign * btc24) / 8, -3, 3),
        clamp((sSign * (chg24 - btc24)) / 20, -3, 3),
        clamp(((ev.metrics?.rsi14 ?? 50) - 50) / 25, -2.5, 2.5),
        clamp((ev.metrics?.zScore ?? 0) / 2.5, -3, 3),
        clamp(flAt(ts) / 30 - 0.3, -1, 3),
        clamp(brAt(ts) / 50 - 1.0, -1, 1),
      ];
      trs.push({
        era, sym, ts, code, dir, slDist, tp1Dist, tp2Dist, x,
        fundBps: fr * 10000, chg24, btc24, fl: flAt(ts), br: brAt(ts),
        e8, e8T, e8NoBe, e8NoTp1, e24Be, e24NoBe, e24NoBeT, e48NoBe,
      });
    }
  }
  return trs;
}

const tStart = Date.now();
console.log('Loading 4 eras across 2021-01 -> 2026-11 (exact evaluateToken tradePlan, ALL 4 states)...');
// Era 1: 2021-2024 1h
async function load21() {
  const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding');
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();
  const ld = [];
  for (let i = 0; i < syms.length; i += 24) {
    const ch = await Promise.all(syms.slice(i, i + 24).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      return Array.isArray(kl) && kl.length >= 200 && Array.isArray(fl) ? { sym, kl: kl.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5] || 0, +r[6] || (+r[5] * +r[4]) || 0]), fl: parseFundArr(fl) } : null;
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  const btc = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]]));
  return extractEra(ld, btc, '21-24');
}
// Era 2: H1 2025 zips (15m -> 1h)
async function loadH1_25() {
  const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
  const sm = new Map();
  for (const { dir, months } of ZIPS) {
    const files = await fs.readdir(dir), fSet = new Set(files);
    for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); }
  }
  const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort();
  const btcM = new Map();
  for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1hFromCsv(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]);
  const ld = [];
  for (let i = 0; i < syms.length; i += 12) {
    const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => {
      const bm = new Map(), fl = [];
      for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) {
        const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]);
        for (const r of agg1hFromCsv(kc)) bm.set(r[0], r);
        fl.push(...parseFundCsv(fc));
      }
      const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t);
      return kl.length >= 200 ? { sym, kl, fl } : null;
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  return extractEra(ld, btcM, 'H1_25');
}
// Era 3: H2 2025 + H1 2026 (15m -> 1h)
async function loadH2_25_H1_26() {
  const d1 = path.join(CACHE, 'token_scanner_2025_h2/klines15m'), d2 = path.join(CACHE, 'token_scanner_2026_h1/klines15m'), fDir = path.join(CACHE, 'mega_7y/funding');
  const sSet = new Set([...(await fs.readdir(d1)), ...(await fs.readdir(d2))].filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)));
  const syms = [...sSet].sort();
  const ld = [];
  for (let i = 0; i < syms.length; i += 20) {
    const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
      const [a1, a2, rf] = await Promise.all([readJson(path.join(d1, `${sym}.json`)), readJson(path.join(d2, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      const comb = [...(Array.isArray(a1) ? a1 : []), ...(Array.isArray(a2) ? a2 : [])];
      if (comb.length < 800) return null;
      return { sym, kl: agg1hFromArr(comb), fl: parseFundArr(rf) };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  const btc = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]]));
  return { trs: await extractEra(ld, btc, '25H2_26H1'), btc };
}
// Era 4: Unseen 224 2025-2026 listings (1h)
async function loadUnseen(btcFallback) {
  const kDir = path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), fDir = path.join(CACHE, 'unseen_2025_2026_listings/funding'), mFDir = path.join(CACHE, 'mega_7y/funding');
  const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();
  const btcM = new Map(btcFallback);
  const btcMega = await readJson(path.join(CACHE, 'mega_7y/1d/BTCUSDT.json'));
  if (Array.isArray(btcMega)) for (const r of btcMega) { const d0 = Math.floor(+r[0] / DAY) * DAY; for (let h = 0; h < 24; h++) if (!btcM.has(d0 + h * HOUR)) btcM.set(d0 + h * HOUR, +r[4]); }
  const ld = [];
  for (let i = 0; i < syms.length; i += 24) {
    const ch = await Promise.all(syms.slice(i, i + 24).map(async (sym) => {
      const [kl, uf, mf] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`)), readJson(path.join(mFDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 180) return null;
      const fl = parseFundArr(Array.isArray(uf) && uf.length ? uf : mf);
      return { sym, kl: kl.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5] || 0, +r[7] || (+r[6] || +r[5] * +r[4]) || 0]), fl };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  return extractEra(ld, btcM, 'UNSEEN_224');
}

const t21 = await load21();
console.log(`  21-24 loaded: ${t21.length} raw candidates (${((Date.now() - tStart) / 1000).toFixed(1)}s)`);
const tH1 = await loadH1_25();
console.log(`  H1_25 loaded: ${tH1.length} raw candidates (${((Date.now() - tStart) / 1000).toFixed(1)}s)`);
const { trs: t2526, btc: btc25 } = await loadH2_25_H1_26();
console.log(`  25H2_26H1 loaded: ${t2526.length} raw candidates (${((Date.now() - tStart) / 1000).toFixed(1)}s)`);
const tUn = await loadUnseen(btc25);
console.log(`  UNSEEN_224 loaded: ${tUn.length} raw candidates (${((Date.now() - tStart) / 1000).toFixed(1)}s)`);

const allTr = [...t21, ...tH1, ...t2526, ...tUn].sort((a, b) => a.ts - b.ts);
const ERA_ORDER = ['21-24', 'H1_25', '25H2_26H1', 'UNSEEN_224'];
const states = ['STRONG_LONG', 'FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT'];

// === Helper: enforce exact 1-open-per-symbol Vanilla Wallet A book & compute stats ===
function runBook(cands, exitFn, { filterFn = null, sizeFn = null, leverage = 3, slotFrac = 0.10, fixedMargin = false, startEq = 1000, maxConcurrent = 10, onClose = null } = {}) {
  const openBySym = new Map(), openArr = [];
  let eq = startEq, pk = startEq, maxDd = 0, ruined = false, grossW = 0, grossL = 0, wins = 0, n = 0, feeSum = 0;
  const reCnt = {}, bySt = {}, daily = new Map(), tradeRs = [];
  const flush = (ts) => {
    for (let i = openArr.length - 1; i >= 0; i--) {
      const o = openArr[i];
      if (o.exitTs <= ts) {
        const pnl = o.notional * (o.r / 100);
        eq += pnl; feeSum += o.notional * (o.fee / 100);
        if (eq <= startEq * 0.05) { eq = Math.max(0, eq); ruined = true; }
        if (eq > pk) pk = eq;
        const dd = pk > 0 ? (pk - eq) / pk * 100 : 100;
        if (dd > maxDd) maxDd = dd;
        const dk = new Date(o.exitTs).toISOString().slice(0, 10);
        daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, eq - pnl));
        if (o.r > 0) { wins++; grossW += o.r; } else grossL += Math.abs(o.r);
        n++; reCnt[o.re] = (reCnt[o.re] || 0) + 1;
        if (!bySt[o.code]) bySt[o.code] = { n: 0, w: 0, sum: 0, sl: 0 };
        bySt[o.code].n++; if (o.r > 0) bySt[o.code].w++; bySt[o.code].sum += o.r; if (o.re === 'HARD_SL') bySt[o.code].sl++;
        tradeRs.push(o.r);
        if (onClose) onClose(o);
        openBySym.delete(o.sym); openArr.splice(i, 1);
      }
    }
  };
  for (const t of cands) {
    flush(t.ts);
    if (ruined || openBySym.has(t.sym) || openArr.length >= maxConcurrent) continue;
    if (filterFn && !filterFn(t)) continue;
    const ex = exitFn(t); if (!ex) continue;
    const mult = sizeFn ? clamp(sizeFn(t), 0, 2.0) : 1;
    if (mult <= 0) continue;
    const margin = fixedMargin ? startEq * slotFrac * mult : Math.max(0, eq * slotFrac * mult);
    const avail = Math.max(0, eq - openArr.reduce((s, o) => s + o.margin, 0));
    const mUse = Math.min(margin, avail);
    if (mUse < startEq * 0.01) continue;
    const rec = { ...t, ...ex, margin: mUse, notional: mUse * leverage };
    openBySym.set(t.sym, rec); openArr.push(rec);
  }
  flush(Infinity);
  const startDay = cands.length ? Math.floor(cands[0].ts / DAY) * DAY : 0;
  const endDay = cands.length ? Math.floor(cands[cands.length - 1].ts / DAY) * DAY : 0;
  const rs = [];
  for (let d = startDay; d <= endDay; d += DAY) rs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  const sr = std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0;
  const spanD = cands.length > 1 ? Math.max(1, (cands[cands.length - 1].ts - cands[0].ts) / DAY) : 1;
  return { n, trDay: n / spanD, wr: n ? wins / n * 100 : 0, pf: grossL > 0 ? grossW / grossL : 0, avg: n ? mean(tradeRs) : 0, sumR: tradeRs.reduce((s, x) => s + x, 0), eq, maxDd, sr, ruined, feeSum, reCnt, bySt, daily };
}

function fmtBook(lbl, b) {
  const slP = b.n ? ((b.reCnt.HARD_SL || 0) / b.n * 100).toFixed(1) : '0.0';
  const beP = b.n ? ((b.reCnt.BE_STOP || 0) / b.n * 100).toFixed(1) : '0.0';
  const tp2P = b.n ? ((b.reCnt.TP2_HIT || 0) / b.n * 100).toFixed(1) : '0.0';
  return `  ${lbl.padEnd(36)} | n=${String(b.n).padStart(5)} (${b.trDay.toFixed(1)}/d) | WR:${b.wr.toFixed(1)}% PF:${b.pf.toFixed(2)} avg:${(b.avg >= 0 ? '+' : '') + b.avg.toFixed(2)}% | TP2:${tp2P}% BE:${beP}% SL:${slP}% | eq:$${b.eq.toFixed(0).padStart(7)} DD:${b.maxDd.toFixed(1).padStart(4)}% SR:${b.sr.toFixed(2).padStart(5)}${b.ruined ? ' RUIN!' : ''}`;
}

// === PART 1: EXACT VANILLA BASELINE + EXIT AUTOPSY ACROSS ALL 4 ERAS ===
console.log('\n=== PART 1: EXACT VANILLA WALLET A (ALL 4 STATES, 3x COMP 10%, max10) vs EXIT REDESIGN ===');
for (const [nm, exFn] of [
  ['E0. EXACT VANILLA 8h (TP1->BE)', (t) => t.e8],
  ['E0T. EXACT VANILLA 8h TORTURE (2x)', (t) => t.e8T],
  ['E1. 8h NO-BE (50@TP1 / 50@TP2)', (t) => t.e8NoBe],
  ['E2. 8h NO-TP1 (100% @ TP2)', (t) => t.e8NoTp1],
  ['E3. 24h TP1->BE', (t) => t.e24Be],
  ['E4. 24h NO-BE (50@TP1 / 50@TP2)', (t) => t.e24NoBe],
  ['E4T. 24h NO-BE TORTURE (2x+slip)', (t) => t.e24NoBeT],
  ['E5. 48h NO-BE (50@TP1 / 50@TP2)', (t) => t.e48NoBe],
]) {
  const b = runBook(allTr, exFn, { leverage: 3, slotFrac: 0.10, fixedMargin: false, startEq: 1000, maxConcurrent: 10 });
  console.log(fmtBook(nm, b));
  if (nm.startsWith('E0.') || nm.startsWith('E4.')) {
    console.log('    ByState:', states.map((s) => { const x = b.bySt[s] || { n: 0, w: 0, sum: 0, sl: 0 }; return `${s.slice(0, 4)} n=${x.n} WR=${x.n ? (x.w / x.n * 100).toFixed(0) : 0}% avg=${x.n ? (x.sum / x.n).toFixed(2) : 0}% SL=${x.n ? (x.sl / x.n * 100).toFixed(0) : 0}%`; }).join(' | '));
    console.log('    ByEra:  ', ERA_ORDER.map((er) => { const eb = runBook(allTr.filter((t) => t.era === er), exFn, { leverage: 3, slotFrac: 0.10, fixedMargin: false, startEq: 1000, maxConcurrent: 10 }); return `${er}:n=${eb.n}/PF=${eb.pf.toFixed(2)}/avg=${eb.avg.toFixed(2)}%/SR=${eb.sr.toFixed(2)}`; }).join(' | '));
  }
}

// === PART 2: VANILLA-CALIBRATED SCALE-FREE MONITOR (TRAINED STRICTLY ON 2021-2024!) ===
function trainMon(exKey, maxH) {
  const rows = [];
  for (const t of allTr) {
    if (t.era !== '21-24') continue;
    const ex = t[exKey]; if (!ex?.snaps?.length) continue;
    const y = ex.re === 'HARD_SL' ? 1 : 0;
    for (const s of ex.snaps) {
      // 6 scale-free features: [fracTime, slLeftFrac, curR/slDist, mfe/slDist, flNow, brNow]
      const vec = [s[0] / maxH, s[5], clamp(s[1] / Math.max(1, t.slDist), -1.5, 3), clamp(s[3] / Math.max(1, t.slDist), 0, 4), s[6], s[7]];
      rows.push({ vec, y, st: t.code });
    }
  }
  const d = 6, mu = Array(d).fill(0), sd = Array(d).fill(0);
  for (const r of rows) for (let i = 0; i < d; i++) mu[i] += r.vec[i];
  for (let i = 0; i < d; i++) mu[i] /= Math.max(1, rows.length);
  for (const r of rows) for (let i = 0; i < d; i++) sd[i] += (r.vec[i] - mu[i]) ** 2;
  for (let i = 0; i < d; i++) sd[i] = Math.max(1e-6, Math.sqrt(sd[i] / Math.max(1, rows.length)));
  // L2 logistic GD
  let b0 = Math.log(Math.max(0.01, mean(rows.map((r) => r.y))) / Math.max(0.01, 1 - mean(rows.map((r) => r.y))));
  const w = Array(d).fill(0), lr = 0.08, l2 = 0.02;
  for (let ep = 0; ep < 60; ep++) {
    let gb = 0; const gw = Array(d).fill(0);
    for (const r of rows) {
      let z = b0; for (let i = 0; i < d; i++) z += clamp((r.vec[i] - mu[i]) / sd[i], -4, 4) * w[i];
      const err = sig(z) - r.y; gb += err;
      for (let i = 0; i < d; i++) gw[i] += err * clamp((r.vec[i] - mu[i]) / sd[i], -4, 4);
    }
    b0 -= lr * (gb / rows.length);
    for (let i = 0; i < d; i++) w[i] -= lr * (gw[i] / rows.length + l2 * w[i]);
  }
  const pred = (t, s) => {
    const vec = [s[0] / maxH, s[5], clamp(s[1] / Math.max(1, t.slDist), -1.5, 3), clamp(s[3] / Math.max(1, t.slDist), 0, 4), s[6], s[7]];
    let z = b0; for (let i = 0; i < d; i++) z += clamp((vec[i] - mu[i]) / sd[i], -4, 4) * w[i];
    return sig(z);
  };
  return { nRows: rows.length, slRate: mean(rows.map((r) => r.y)) * 100, pred, w, b0 };
}

function applyMon(t, exKey, mon, thr, onlySS = false) {
  const ex = t[exKey]; if (!ex?.snaps?.length || (onlySS && t.code !== 'STRONG_SHORT')) return ex;
  for (const s of ex.snaps) {
    if (s[8] >= ex.exitTs) break;
    if (mon.pred(t, s) >= thr) return { ...ex, r: Math.max(-100, s[2]), re: 'MON_CUT', exitTs: s[8], ageH: s[0] };
  }
  return ex;
}

const mon8 = trainMon('e8', 8);
const mon24 = trainMon('e24Be', 24);
console.log(`\n=== PART 2: VANILLA-CALIBRATED SCALE-FREE MONITOR (TRAINED STRICTLY ON 2021-24, BLIND OOS = H1_25 + 25H2_26H1 + UNSEEN_224!) ===`);
console.log(`  mon8 trained: ${mon8.nRows} 1h snaps, SL rate=${mon8.slRate.toFixed(1)}% | w=[${mon8.w.map((v) => v.toFixed(2)).join(',')}]`);
console.log(`  mon24 trained: ${mon24.nRows} 1h snaps, SL rate=${mon24.slRate.toFixed(1)}% | w=[${mon24.w.map((v) => v.toFixed(2)).join(',')}]`);
const oosTr = allTr.filter((t) => t.era !== '21-24');
for (const [nm, exFn] of [
  ['OOS BASE E0 (8h TP1->BE)', (t) => t.e8],
  ['OOS E0 + Mon8 >= 0.55 (ALL)', (t) => applyMon(t, 'e8', mon8, 0.55)],
  ['OOS E0 + Mon8 >= 0.65 (ALL)', (t) => applyMon(t, 'e8', mon8, 0.65)],
  ['OOS E0 + Mon8 >= 0.55 (SS only)', (t) => applyMon(t, 'e8', mon8, 0.55, true)],
  ['OOS BASE E3 (24h TP1->BE)', (t) => t.e24Be],
  ['OOS E3 + Mon24 >= 0.55 (ALL)', (t) => applyMon(t, 'e24Be', mon24, 0.55)],
  ['OOS E3 + Mon24 >= 0.65 (ALL)', (t) => applyMon(t, 'e24Be', mon24, 0.65)],
  ['OOS E3 + Mon24 >= 0.55 (SS only)', (t) => applyMon(t, 'e24Be', mon24, 0.55, true)],
]) {
  const b = runBook(oosTr, exFn, { leverage: 3, slotFrac: 0.10, fixedMargin: false, startEq: 1000, maxConcurrent: 10 });
  console.log(fmtBook(nm, b) + ` cuts=${b.reCnt.MON_CUT || 0}`);
}

// === PART 3: GENUINE CAUSAL ONLINE "COMPUTERIZED BRAIN" (UPDATES STRICTLY ON exitTs <= t!) ===
function makeBrain({ perState = true, lr = 0.015, l2 = 0.08, warmup = 80, kind = 'ridge' } = {}) {
  const D = 20;
  const blank = () => ({ w: Array(D).fill(0), b: 0, n: 0 });
  const m = perState ? Object.fromEntries(states.map((s) => [s, blank()])) : { ALL: blank() };
  const get = (st) => (perState ? m[st] : m.ALL);
  return {
    predict(t) {
      const s = get(t.code);
      if (s.n < warmup) return kind === 'logit' ? 0.25 : 0;
      let z = s.b; for (let i = 0; i < D; i++) z += t.x[i] * s.w[i];
      return kind === 'logit' ? sig(z) : z;
    },
    update(t) {
      const s = get(t.code);
      let z = s.b; for (let i = 0; i < D; i++) z += t.x[i] * s.w[i];
      const step = lr / Math.sqrt(1 + s.n * 0.005);
      if (kind === 'logit') {
        const y = t.re === 'HARD_SL' ? 1 : 0, err = sig(z) - y;
        s.b -= step * err;
        for (let i = 0; i < D; i++) s.w[i] -= step * (err * t.x[i] + l2 * s.w[i]);
      } else {
        const y = clamp(t.r / 10, -4, 4), err = z - y;
        s.b -= step * err;
        for (let i = 0; i < D; i++) s.w[i] -= step * (err * t.x[i] + l2 * s.w[i]);
      }
      s.n++;
    },
    stats() { return Object.entries(m).map(([k, v]) => `${k.slice(0, 4)}:${v.n}`).join(','); },
  };
}

function makeCoinMem() {
  const mem = new Map();
  return {
    allow(t) {
      const c = mem.get(t.sym); if (!c) return 1;
      if (c.slStreak >= 2 && t.ts - c.lastTs < 7 * DAY) return 0; // cooldown repeat loser coins
      if (c.emaR < -4) return 0.5;
      return 1;
    },
    update(o) {
      const c = mem.get(o.sym) || { emaR: 0, slStreak: 0, lastTs: 0 };
      c.emaR = 0.7 * c.emaR + 0.3 * o.r;
      c.slStreak = o.re === 'HARD_SL' ? c.slStreak + 1 : 0;
      c.lastTs = o.exitTs;
      mem.set(o.sym, c);
    },
  };
}

console.log('\n=== PART 3: CAUSAL ONLINE ML BRAIN (UPDATES STRICTLY AFTER exitTs <= t, FULL 5.9Y!) ===');
function testBrain(lbl, exKey, { perState = true, kind = 'ridge', sizeMode = 'gate0', thr = 0, useCoinMem = false, useMon = null, monThr = 0.60, leverage = 3, slotFrac = 0.10, maxConcurrent = 10, fixedMargin = false, list = allTr } = {}) {
  const br = kind === 'none' ? null : makeBrain({ perState, kind });
  const cm = useCoinMem ? makeCoinMem() : null;
  const exFn = (t) => (useMon ? applyMon(t, exKey, useMon, monThr) : t[exKey]);
  const szFn = (t) => {
    let m = cm ? cm.allow(t) : 1;
    if (m <= 0) return 0;
    if (!br) return m;
    const p = br.predict(t);
    if (kind === 'ridge') {
      if (sizeMode === 'gate0') return p < thr ? 0 : m;
      if (sizeMode === 'soft') return p < -0.15 ? 0 : (p < 0.05 ? 0.5 * m : (p > 0.25 ? 1.5 * m : m));
    } else {
      if (sizeMode === 'gate') return p >= thr ? 0 : m;
      if (sizeMode === 'soft') return p >= 0.45 ? 0 : (p >= 0.30 ? 0.5 * m : m);
    }
    return m;
  };
  const b = runBook(list, exFn, { sizeFn: szFn, leverage, slotFrac, maxConcurrent, fixedMargin, startEq: 1000, onClose: (o) => { if (br) br.update(o); if (cm) cm.update(o); } });
  console.log(fmtBook(lbl, b) + (br ? ` [${br.stats()}]` : ''));
  return b;
}

const bBase = testBrain('B0. BASE E0 (8h TP1->BE, 3x)', 'e8', { kind: 'none' });
testBrain('B1. E0 + Ridge(pool) gate>0', 'e8', { perState: false, kind: 'ridge', sizeMode: 'gate0', thr: 0 });
testBrain('B2. E0 + Ridge(state) gate>0', 'e8', { perState: true, kind: 'ridge', sizeMode: 'gate0', thr: 0 });
testBrain('B3. E0 + Ridge(state) soft .5/1/1.5', 'e8', { perState: true, kind: 'ridge', sizeMode: 'soft' });
testBrain('B4. E0 + Logit P(SL) gate<0.35', 'e8', { perState: true, kind: 'logit', sizeMode: 'gate', thr: 0.35 });
testBrain('B5. E0 + Logit P(SL) soft', 'e8', { perState: true, kind: 'logit', sizeMode: 'soft' });
testBrain('B6. E0 + CoinMem (2x SL=7d skip)', 'e8', { kind: 'none', useCoinMem: true });
testBrain('B7. E0 + Ridge(state)soft + CoinMem', 'e8', { perState: true, kind: 'ridge', sizeMode: 'soft', useCoinMem: true });
const bE4 = testBrain('C0. BASE E4 (24h NO-BE, 3x)', 'e24NoBe', { kind: 'none' });
testBrain('C1. E4 + Ridge(pool) gate>0', 'e24NoBe', { perState: false, kind: 'ridge', sizeMode: 'gate0', thr: 0 });
testBrain('C2. E4 + Ridge(state) soft .5/1/1.5', 'e24NoBe', { perState: true, kind: 'ridge', sizeMode: 'soft' });
testBrain('C3. E4 + Logit P(SL) soft', 'e24NoBe', { perState: true, kind: 'logit', sizeMode: 'soft' });
testBrain('C4. E4 + CoinMem', 'e24NoBe', { kind: 'none', useCoinMem: true });
testBrain('C5. E4 + Ridge(pool)soft + CoinMem', 'e24NoBe', { perState: false, kind: 'ridge', sizeMode: 'soft', useCoinMem: true });
testBrain('C6. E4 + UNSEEN/OOS TORTURE (2x)', 'e24NoBeT', { perState: false, kind: 'ridge', sizeMode: 'soft', useCoinMem: true });

// === PART 4: BLIND OOS ERA CHECK (25H2_26H1 & UNSEEN_224) + LEVERAGE/RUIN TEST (1x/2x/3x/5x) ===
console.log('\n=== PART 4: BLIND 2025-26 & UNSEEN_224 + LEVERAGE/RUIN STRESS (1x, 2x, 3x, 5x) ===');
for (const er of ['21-24', 'H1_25', '25H2_26H1', 'UNSEEN_224']) {
  const sub = allTr.filter((t) => t.era === er);
  console.log(`  -- ERA ${er} (${sub.length} raw cands) --`);
  testBrain(`  ${er} E0 BASE`, 'e8', { kind: 'none', list: sub });
  testBrain(`  ${er} E0+Ridge(pool)soft+CM`, 'e8', { perState: false, kind: 'ridge', sizeMode: 'soft', useCoinMem: true, list: sub });
  testBrain(`  ${er} E4 (24h NO-BE)`, 'e24NoBe', { kind: 'none', list: sub });
  testBrain(`  ${er} E4+Ridge(pool)soft+CM`, 'e24NoBe', { perState: false, kind: 'ridge', sizeMode: 'soft', useCoinMem: true, list: sub });
}
console.log('\n  -- FULL 5.9Y LEVERAGE & RUIN CURVE (COMP 10%/slot, max10) --');
for (const lev of [1, 2, 3, 5]) {
  testBrain(`E0 (8h BE) ${lev}x COMP`, 'e8', { kind: 'none', leverage: lev });
  testBrain(`E4 (24h NO-BE) ${lev}x COMP`, 'e24NoBe', { kind: 'none', leverage: lev });
  testBrain(`E4+Ridge(pool)soft ${lev}x COMP`, 'e24NoBe', { perState: false, kind: 'ridge', sizeMode: 'soft', leverage: lev });
}
console.log('\n  -- STATE-LEVEL CHECK: DROP STRONG_SHORT vs KEEP (EXACT LIVE INSIGHT!) --');
testBrain('E0 ALL 4 STATES (3x)', 'e8', { kind: 'none' });
testBrain('E0 DROP STRONG_SHORT (3x)', 'e8', { kind: 'none', list: allTr.filter((t) => t.code !== 'STRONG_SHORT') });
testBrain('E0 ONLY STRONG_LONG (3x)', 'e8', { kind: 'none', list: allTr.filter((t) => t.code === 'STRONG_LONG') });
testBrain('E0 ONLY FLIP_SHORT (3x)', 'e8', { kind: 'none', list: allTr.filter((t) => t.code === 'FLIP_SHORT') });
testBrain('E0 ONLY CAPIT_FLIP (3x)', 'e8', { kind: 'none', list: allTr.filter((t) => t.code === 'CAPITULATION_FLIP') });
testBrain('E0 ONLY STRONG_SHORT (3x)', 'e8', { kind: 'none', list: allTr.filter((t) => t.code === 'STRONG_SHORT') });
testBrain('E4 ONLY STRONG_LONG (3x)', 'e24NoBe', { kind: 'none', list: allTr.filter((t) => t.code === 'STRONG_LONG') });
testBrain('E4 ONLY FLIP_SHORT (3x)', 'e24NoBe', { kind: 'none', list: allTr.filter((t) => t.code === 'FLIP_SHORT') });
testBrain('E4 ONLY CAPIT_FLIP (3x)', 'e24NoBe', { kind: 'none', list: allTr.filter((t) => t.code === 'CAPITULATION_FLIP') });
testBrain('E4 ONLY STRONG_SHORT (3x)', 'e24NoBe', { kind: 'none', list: allTr.filter((t) => t.code === 'STRONG_SHORT') });
console.log(`\nTotal runtime: ${((Date.now() - tStart) / 1000).toFixed(1)}s`);
