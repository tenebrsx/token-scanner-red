/**
 * PHASE 159 — CRACK & TORTURE L7 (CRASH RECLAIM) + L3 (REAL STRONG_LONG) + LAST-STAND SHORT HUNT
 *
 * ZERO edits to stateMachine.js or ANY live/gainer bot!
 * Built directly from phase158 carnage:
 *   1. L7_CRASH_FLUSH_REV plateau & horizon check (12h/18h/24h/36h, fl 15..50%, wick .25..45%,
 *      TP 15..30%, SL 10..25%) + CLUSTER-SAFE sizing (max 50% exposure, 2/12h cap, volatility cap!)
 *   2. L3_NEGFUND_SQUEEZE ("REAL STRONG_LONG") grid & plateau (fund <= -5/-10/-15/-20/-30bp,
 *      z cap, hold 12..72h, TP/SL) — check if it passes 4/4 eras + EX-T10 + 2x torture!
 *   3. LAST-STAND SHORT HUNT: extreme positive funding (+10/+20/+30bp) + vertical pump + reversal
 *      (does ANY high-accuracy directional SHORT exist across 4/4 eras?)
 *   4. Combined L7 + L3 (anti-correlated crash + squeeze siblings!) with cluster-safe cap:
 *      4/4 eras, 1x/1.5x/2x/3x, EX-T10, 2x torture, ρ(L7, L3), and 5k paired bootstrap!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const corr = (a, b) => { const ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; } return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { return (await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 })).stdout; } catch { return null; } }
function agg1hFromArr(kl) { const mp = new Map(); for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }
function agg1hFromCsv(csv) { const mp = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }
function parseFundArr(arr) { const seen = new Set(), out = []; if (!Array.isArray(arr)) return out; for (const e of arr) { const t = Array.isArray(e) ? +e[0] : +e.time, r = Array.isArray(e) ? +e[1] : +e.rate; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); } return out.sort((a, b) => a.t - b.t); }
function parseFundCsv(csv) { const seen = new Set(), out = []; if (!csv) return out; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); } return out.sort((a, b) => a.t - b.t); }

function simTrade(kl, fl, k, fi, ts, ePx, side, maxH, slFrac, tpFrac, feePct = 0.12, slSlipPct = 0) {
  const isS = side === -1;
  const sl = isS ? ePx * (1 + slFrac) : ePx * (1 - slFrac);
  const tp = tpFrac > 0 ? (isS ? ePx * (1 - tpFrac) : ePx * (1 + tpFrac)) : 0;
  let cf = 0, q = fi + 1;
  for (let f = 1; f <= maxH; f++) {
    const br = kl[k + f]; if (!br) break;
    const bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = (isS ? cf : -cf) * 100;
    if (isS ? h >= sl : l <= sl) {
      const xp = (isS ? Math.max(sl, o) : Math.min(sl, o)) * (isS ? (1 + slSlipPct / 100) : (1 - slSlipPct / 100));
      return { r: Math.max(-100, (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100 + fAcc - feePct), re: 'SL', exitTs: bts };
    }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) return { r: tpFrac * 100 + fAcc - feePct, re: 'TP', exitTs: bts };
    if (f === maxH) return { r: Math.max(-100, (isS ? (ePx - c) : (c - ePx)) / ePx * 100 + fAcc - feePct), re: 'TIME', exitTs: bts };
  }
  return null;
}

const ERAS = ['21-24', 'H1_25', '25H2_26H1', 'UNSEEN_224'];
const l7Ev = [], l3Ev = [], shEv = [];

async function scanEra(ld, btcM, era) {
  const fC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) {
    const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100;
    tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1);
  }
  const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
  for (const { sym, kl, fl } of ld) {
    const n = kl.length; if (n < 160) continue;
    const qvP = new Float64Array(n + 1); for (let k = 0; k < n; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0, lastL7 = 0, lastL3 = 0, lastSh = 0;
    for (let k = 74; k < n - 74; k++) {
      const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
      const qv = qvP[k + 1] - qvP[k + 1 - 24]; if (!(c > 0 && o > 0 && qv >= 5e6)) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0, frBps = fr * 10000;
      const c24 = +kl[k - 24][4], c72 = +kl[k - 72][4], c4 = +kl[k - 4][4];
      const chg24 = (c - c24) / c24 * 100, chg72 = (c - c72) / c72 * 100, chg4 = (c - c4) / c4 * 100;
      const rngB = Math.max(1e-12, h - l), uW = (h - Math.max(o, c)) / rngB, lW = (Math.min(o, c) - l) / rngB;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const flPct = flAt(ts);
      const isL7 = chg24 <= -18 && lW >= 0.25 && c > o && flPct >= 15;
      const isL3 = chg24 >= 0 && frBps <= -5;
      const isSh = chg24 >= 18 && frBps >= 8 && c < o;
      if (!isL7 && !isL3 && !isSh) continue;
      let sumPV = 0, sumV = 0, sumC = 0, sumC2 = 0, cvd6N = 0, v6 = 0;
      for (let j = k - 23; j <= k; j++) {
        const bc = +kl[j][4], bh = +kl[j][2], bl = +kl[j][3], bv = +kl[j][5] || 0;
        sumPV += ((bh + bl + bc) / 3) * bv; sumV += bv; sumC += bc; sumC2 += bc * bc;
        if (j > k - 6) { v6 += bv; if (bh > bl) cvd6N += ((2 * bc - bh - bl) / (bh - bl)) * bv; }
      }
      const vwap = sumV > 0 ? sumPV / sumV : c, meanC = sumC / 24;
      const z = (c - vwap) / Math.max(c * 0.005, Math.sqrt(Math.max(1e-12, sumC2 / 24 - meanC * meanC)));
      const cvd6 = v6 > 0 ? cvd6N / v6 : 0;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;

      if (isL7 && ts - lastL7 >= 24 * HOUR) {
        lastL7 = ts;
        const p = {};
        for (const [nm, mh, sl, tp] of [['h12', 12, 0.15, 0.20], ['h18', 18, 0.15, 0.22], ['h24', 24, 0.15, 0.25], ['h24s20', 24, 0.20, 0.25], ['h24t30', 24, 0.15, 0.30], ['h36', 36, 0.15, 0.25], ['h24s10', 24, 0.10, 0.25]]) p[nm] = simTrade(kl, fl, k, fi, ts, ePx, 1, mh, sl, tp);
        p.h24T = simTrade(kl, fl, k, fi, ts, ePx, 1, 24, 0.15, 0.25, 0.24, 0.35);
        p.h24s20T = simTrade(kl, fl, k, fi, ts, ePx, 1, 24, 0.20, 0.25, 0.24, 0.35);
        l7Ev.push({ era, sym, ts, side: 1, chg24, lW, fl: flPct, frBps, btc24, cvd6, z, p });
      }
      if (isL3 && c > vwap && cvd6 >= 0.05 && ts - lastL3 >= 24 * HOUR) {
        lastL3 = ts;
        const p = {
          h12: simTrade(kl, fl, k, fi, ts, ePx, 1, 12, 0.10, 0.20),
          h24: simTrade(kl, fl, k, fi, ts, ePx, 1, 24, 0.15, 0.30),
          h48: simTrade(kl, fl, k, fi, ts, ePx, 1, 48, 0.20, 0.40),
          h48T: simTrade(kl, fl, k, fi, ts, ePx, 1, 48, 0.20, 0.40, 0.24, 0.35),
          h72: simTrade(kl, fl, k, fi, ts, ePx, 1, 72, 0.25, 0.50),
          h72T: simTrade(kl, fl, k, fi, ts, ePx, 1, 72, 0.25, 0.50, 0.24, 0.35),
        };
        l3Ev.push({ era, sym, ts, side: 1, chg24, frBps, z, cvd6, btc24, p });
      }
      if (isSh && ts - lastSh >= 24 * HOUR) {
        lastSh = ts;
        const p = {
          h12: simTrade(kl, fl, k, fi, ts, ePx, -1, 12, 0.12, 0.18),
          h24: simTrade(kl, fl, k, fi, ts, ePx, -1, 24, 0.15, 0.25),
          h48: simTrade(kl, fl, k, fi, ts, ePx, -1, 48, 0.20, 0.30),
          h48T: simTrade(kl, fl, k, fi, ts, ePx, -1, 48, 0.20, 0.30, 0.24, 0.35),
        };
        shEv.push({ era, sym, ts, side: -1, chg24, chg72, chg4, uW, frBps, z, cvd6, btc24, p });
      }
    }
  }
}

const t0 = Date.now();
console.log('Loading 4 eras (2021-01 -> 2026-11, incl. UNSEEN_224)...');
async function load21() { const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json'))); const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const ld = []; for (let i = 0; i < syms.length; i += 28) { const ch = await Promise.all(syms.slice(i, i + 28).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 200 && Array.isArray(fl) ? { sym, kl: kl.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5] || 0, +r[6] || (+r[5] * +r[4]) || 0]), fl: parseFundArr(fl) } : null; })); for (const c of ch) if (c) ld.push(c); } await scanEra(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]])), '21-24'); }
async function loadH1() { const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }]; const sm = new Map(); for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } } const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort(); const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1hFromCsv(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]); const ld = []; for (let i = 0; i < syms.length; i += 14) { const ch = await Promise.all(syms.slice(i, i + 14).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1hFromCsv(kc)) bm.set(r[0], r); fl.push(...parseFundCsv(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 200 ? { sym, kl, fl } : null; })); for (const c of ch) if (c) ld.push(c); } await scanEra(ld, btcM, 'H1_25'); }
async function loadH226() { const d1 = path.join(CACHE, 'token_scanner_2025_h2/klines15m'), d2 = path.join(CACHE, 'token_scanner_2026_h1/klines15m'), fDir = path.join(CACHE, 'mega_7y/funding'); const syms = [...new Set([...(await fs.readdir(d1)), ...(await fs.readdir(d2))].filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)))].sort(); const ld = []; for (let i = 0; i < syms.length; i += 20) { const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => { const [a1, a2, rf] = await Promise.all([readJson(path.join(d1, `${sym}.json`)), readJson(path.join(d2, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); const comb = [...(Array.isArray(a1) ? a1 : []), ...(Array.isArray(a2) ? a2 : [])]; return comb.length >= 800 ? { sym, kl: agg1hFromArr(comb), fl: parseFundArr(rf) } : null; })); for (const c of ch) if (c) ld.push(c); } const btc = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]])); await scanEra(ld, btc, '25H2_26H1'); return btc; }
async function loadUnseen(btcFb) { const kDir = path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), fDir = path.join(CACHE, 'unseen_2025_2026_listings/funding'), mFDir = path.join(CACHE, 'mega_7y/funding'); const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const btcM = new Map(btcFb), bm = await readJson(path.join(CACHE, 'mega_7y/1d/BTCUSDT.json')); if (Array.isArray(bm)) for (const r of bm) { const d0 = Math.floor(+r[0] / DAY) * DAY; for (let h = 0; h < 24; h++) if (!btcM.has(d0 + h * HOUR)) btcM.set(d0 + h * HOUR, +r[4]); } const ld = []; for (let i = 0; i < syms.length; i += 24) { const ch = await Promise.all(syms.slice(i, i + 24).map(async (sym) => { const [kl, uf, mf] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`)), readJson(path.join(mFDir, `${sym}.json`))]); if (!Array.isArray(kl) || kl.length < 180) return null; return { sym, kl: kl.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5] || 0, +r[6] || +r[5] * +r[4] || 0]), fl: parseFundArr(Array.isArray(uf) && uf.length ? uf : mf) }; })); for (const c of ch) if (c) ld.push(c); } await scanEra(ld, btcM, 'UNSEEN_224'); }

await load21(); await loadH1(); const btc = await loadH226(); await loadUnseen(btc);
console.log(`Loaded in ${((Date.now() - t0) / 1000).toFixed(1)}s: L7=${l7Ev.length} L3=${l3Ev.length} SH=${shEv.length}`);

// Helpers
const statE = (arr, pk) => { let w = 0, gw = 0, gl = 0, sum = 0, n = 0; for (const t of arr) { const x = t.p[pk]; if (!x) continue; n++; sum += x.r; if (x.r > 0) { w++; gw += x.r; } else gl += Math.abs(x.r); } return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 99, avg: n ? sum / n : 0 }; };
const fmtE = (lbl, arr, pk) => { const s = statE(arr, pk); const es = ERAS.map((e) => { const x = statE(arr.filter((t) => t.era === e), pk); return `${e.slice(0, 2)}:${x.n ? (x.avg >= 0 ? '+' : '') + x.avg.toFixed(1) : '-'}(${x.n})`; }).join(' '); const g = ERAS.filter((e) => { const x = statE(arr.filter((t) => t.era === e), pk); return x.n > 0 && x.avg > 0; }).length; console.log(`  ${lbl.padEnd(32)} n=${String(s.n).padStart(4)} WR:${s.wr.toFixed(1)}% PF:${s.pf.toFixed(2)} avg:${(s.avg >= 0 ? '+' : '') + s.avg.toFixed(2)}% | ${g}/4 [${es}]`); };

function simBook(trades, pk, { lev = 2, slotFrac = 0.08, maxConc = 10, maxPer12h = 99, maxTotMargin = 0.80, dropSyms = null } = {}) {
  const list = trades.filter((t) => t.p[pk] && (!dropSyms || !dropSyms.has(t.sym))).sort((a, b) => a.ts - b.ts);
  const open = new Map(), arr = [], recent = [], daily = new Map();
  let eq = 1000, pkEq = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, ruined = false;
  const fl = (ts) => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i].ex.exitTs <= ts) { const o = arr[i], pnl = o.not * (o.ex.r / 100), prev = eq; eq += pnl; if (eq <= 50) { eq = Math.max(0, eq); ruined = true; } if (eq > pkEq) pkEq = eq; dd = Math.max(dd, pkEq > 0 ? (pkEq - eq) / pkEq * 100 : 100); const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10); daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev)); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(o.sym); arr.splice(i, 1); } };
  for (const t of list) {
    fl(t.ts); if (ruined || open.has(t.sym) || arr.length >= maxConc) continue;
    while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift();
    if (recent.length >= maxPer12h) continue;
    const used = arr.reduce((s, o) => s + o.m, 0);
    const m = Math.min(eq * slotFrac, Math.max(0, eq * maxTotMargin - used));
    if (m < 10) continue;
    const o = { sym: t.sym, ex: t.p[pk], m, not: m * lev }; open.set(t.sym, o); arr.push(o); recent.push(t.ts);
  }
  fl(Infinity);
  const d0 = Date.UTC(2021, 0, 1), d1 = Date.UTC(2026, 10, 30);
  const drs = []; for (let d = d0; d <= d1; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  const sr = std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0;
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr, ruined, drs };
}
const pl = (lbl, r) => console.log(`  ${lbl.padEnd(36)} | n=${String(r.n).padStart(4)} WR:${r.wr.toFixed(1)}% PF:${r.pf.toFixed(2)} | $${r.eq.toFixed(0).padStart(8)} DD:${r.dd.toFixed(1).padStart(4)}% SR:${r.sr.toFixed(2).padStart(5)}${r.ruined ? ' RUIN' : ''}`);

console.log('\n=== PART 1: L7_CRASH_FLUSH_REV PLATEAU CHECK (NEIGHBOR STABILITY — NO CHERRY PICK!) ===');
const l7Base = l7Ev.filter((t) => t.chg24 <= -20 && t.lW >= 0.35 && t.fl >= 20);
for (const pk of ['h12', 'h18', 'h24s10', 'h24', 'h24s20', 'h24t30', 'h36']) fmtE(`L7 base(20/.35/fl20) ${pk}`, l7Base, pk);
for (const flM of [15, 20, 30, 40, 50]) fmtE(`L7 fl>=${flM}% (20/.35, h24)`, l7Ev.filter((t) => t.chg24 <= -20 && t.lW >= 0.35 && t.fl >= flM), 'h24');
for (const wk of [0.25, 0.35, 0.45]) fmtE(`L7 lW>=${wk} (20/fl20, h24)`, l7Ev.filter((t) => t.chg24 <= -20 && t.lW >= wk && t.fl >= 20), 'h24');
for (const dp of [-18, -20, -25, -30]) fmtE(`L7 chg<=${dp}% (.35/fl20, h24)`, l7Ev.filter((t) => t.chg24 <= dp && t.lW >= 0.35 && t.fl >= 20), 'h24');

console.log('\n=== PART 2: L3_NEGFUND_SQUEEZE ("REAL STRONG_LONG") PLATEAU CHECK ===');
for (const fB of [-5, -10, -15, -20, -30]) fmtE(`L3 fund<=${fB}bp (h48)`, l3Ev.filter((t) => t.frBps <= fB && t.chg24 >= 4), 'h48');
for (const pk of ['h12', 'h24', 'h48', 'h72']) fmtE(`L3 f<=-10bp chg>=4 (${pk})`, l3Ev.filter((t) => t.frBps <= -10 && t.chg24 >= 4), pk);
fmtE('L3 f<=-10bp chg>=4 z<=2.0 (h48)', l3Ev.filter((t) => t.frBps <= -10 && t.chg24 >= 4 && t.z <= 2.0), 'h48');
fmtE('L3 f<=-15bp chg>=6 cvd>=.15 (h48)', l3Ev.filter((t) => t.frBps <= -15 && t.chg24 >= 6 && t.cvd6 >= 0.15), 'h48');
fmtE('L3 f<=-15bp chg>=6 cvd>=.15 (h72)', l3Ev.filter((t) => t.frBps <= -15 && t.chg24 >= 6 && t.cvd6 >= 0.15), 'h72');
fmtE('L3 f<=-10bp chg4>0 z<=1.8 (h48)', l3Ev.filter((t) => t.frBps <= -10 && t.chg24 >= 2 && t.z <= 1.8), 'h48');

console.log('\n=== PART 3: LAST-STAND DIRECTIONAL SHORT HUNT (EXTREME +FUND + PUMP + REVERSAL) ===');
for (const [nm, pred, pk] of [
  ['SH f>=+8bp chg>=18 z>=1.5 uW>=.3', (t) => t.frBps >= 8 && t.chg24 >= 18 && t.z >= 1.5 && t.uW >= 0.30, 'h24'],
  ['SH f>=+10bp chg>=25 uW>=.35', (t) => t.frBps >= 10 && t.chg24 >= 25 && t.uW >= 0.35, 'h24'],
  ['SH f>=+15bp chg>=20 red (h24)', (t) => t.frBps >= 15 && t.chg24 >= 20, 'h24'],
  ['SH f>=+20bp chg>=20 red (h24)', (t) => t.frBps >= 20 && t.chg24 >= 20, 'h24'],
  ['SH f>=+10bp chg72>=40 z>=1.8', (t) => t.frBps >= 10 && t.chg72 >= 40 && t.z >= 1.8, 'h48'],
  ['SH f>=+10bp chg>=25 cvd<=-.10', (t) => t.frBps >= 10 && t.chg24 >= 25 && t.cvd6 <= -0.10, 'h24'],
  ['SH f>=+8bp chg>=25 chg4<0 z>=2', (t) => t.frBps >= 8 && t.chg24 >= 25 && t.chg4 < 0 && t.z >= 2.0, 'h24'],
  ['SH f>=+15bp chg>=30 btc<0', (t) => t.frBps >= 15 && t.chg24 >= 30 && t.btc24 < 0, 'h48'],
]) fmtE(nm, shEv.filter(pred), pk);

console.log('\n=== PART 4: CLUSTER-SAFE PORTFOLIO & ANTI-CORRELATED SIBLINGS (L7 + L3, 4 ERAS, EX-T10, 2x TORTURE!) ===');
const l7W = l7Ev.filter((t) => t.chg24 <= -20 && t.lW >= 0.35 && t.fl >= 20);
const l7W30 = l7Ev.filter((t) => t.chg24 <= -20 && t.lW >= 0.35 && t.fl >= 30);
const l3W = l3Ev.filter((t) => t.frBps <= -10 && t.chg24 >= 4 && t.z <= 2.5);
const symP7 = new Map(); for (const t of l7W) symP7.set(t.sym, (symP7.get(t.sym) || 0) + (t.p.h24?.r || 0));
const d10L7 = new Set([...symP7.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
const symP3 = new Map(); for (const t of l3W) symP3.set(t.sym, (symP3.get(t.sym) || 0) + (t.p.h48?.r || 0));
const d10L3 = new Set([...symP3.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));

const r7_2x_raw = simBook(l7W, 'h24', { lev: 2, slotFrac: 0.10, maxConc: 10, maxTotMargin: 1.0 });
const r7_2x_safe = simBook(l7W, 'h24', { lev: 2, slotFrac: 0.08, maxConc: 8, maxPer12h: 3, maxTotMargin: 0.64 });
const r7_3x_safe = simBook(l7W, 'h24', { lev: 3, slotFrac: 0.06, maxConc: 8, maxPer12h: 3, maxTotMargin: 0.48 });
const r7_2x_s20 = simBook(l7W, 'h24s20', { lev: 2, slotFrac: 0.08, maxConc: 8, maxPer12h: 3, maxTotMargin: 0.64 });
const r7_30 = simBook(l7W30, 'h24', { lev: 2, slotFrac: 0.08, maxConc: 8, maxPer12h: 3, maxTotMargin: 0.64 });
const r7_2x_T = simBook(l7W, 'h24T', { lev: 2, slotFrac: 0.08, maxConc: 8, maxPer12h: 3, maxTotMargin: 0.64 });
const r7_2x_E = simBook(l7W, 'h24', { lev: 2, slotFrac: 0.08, maxConc: 8, maxPer12h: 3, maxTotMargin: 0.64, dropSyms: d10L7 });
const r3_2x = simBook(l3W, 'h48', { lev: 2, slotFrac: 0.08, maxConc: 8, maxPer12h: 3, maxTotMargin: 0.64 });
const r3_2x_T = simBook(l3W, 'h48T', { lev: 2, slotFrac: 0.08, maxConc: 8, maxPer12h: 3, maxTotMargin: 0.64 });
const r3_2x_E = simBook(l3W, 'h48', { lev: 2, slotFrac: 0.08, maxConc: 8, maxPer12h: 3, maxTotMargin: 0.64, dropSyms: d10L3 });
const r3_15x = simBook(l3W, 'h48', { lev: 1.5, slotFrac: 0.08, maxConc: 8, maxPer12h: 3, maxTotMargin: 0.64 });
const r3_3x = simBook(l3W, 'h48', { lev: 3, slotFrac: 0.05, maxConc: 8, maxPer12h: 3, maxTotMargin: 0.40 });

pl('L7 raw 2x (10s 10%, uncap)', r7_2x_raw);
pl('L7 SAFE 2x (8s 8%, 3/12h)', r7_2x_safe);
pl('L7 SAFE 2x SL20 (8s 8%, 3/12h)', r7_2x_s20);
pl('L7 SAFE 3x (8s 6%, 3/12h)', r7_3x_safe);
pl('L7 fl>=30 SAFE 2x (3/12h)', r7_30);
pl('L7 SAFE 2x TORTURE (2x fee+sl)', r7_2x_T);
pl('L7 SAFE 2x EX-TOP-10', r7_2x_E);
pl('L3(f<=-10) SAFE 1.5x (h48)', r3_15x);
pl('L3(f<=-10) SAFE 2x (h48)', r3_2x);
pl('L3(f<=-10) SAFE 3x (5% slot)', r3_3x);
pl('L3(f<=-10) SAFE 2x TORTURE', r3_2x_T);
pl('L3(f<=-10) SAFE 2x EX-TOP-10', r3_2x_E);

// Combine L7 (24h crash sibling) + L3 (48h neg-fund squeeze sibling) = 50/50 daily blend AND joint book!
const rho = corr(r7_2x_safe.drs, r3_2x.drs);
console.log(`\n  CORRELATION ρ(L7_SAFE_2x, L3_SAFE_2x) = ${rho.toFixed(4)}  <-- anti-correlated or orthogonal?`);
const blendRs = r7_2x_safe.drs.map((x, i) => 0.5 * x + 0.5 * r3_2x.drs[i]);
const blendTRs = r7_2x_T.drs.map((x, i) => 0.5 * x + 0.5 * r3_2x_T.drs[i]);
const statsFromRs = (lbl, rs) => { let e = 1000, pk = 1000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); } const sr = std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0; const cagr = ((e / 1000) ** (365 / rs.length) - 1) * 100; console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(8)} (${cagr.toFixed(0)}% CAGR) | DD:${dd.toFixed(1).padStart(4)}% | SR:${sr.toFixed(2).padStart(5)}`); };
statsFromRs('50/50 BLEND L7+L3 (SAFE 2x)', blendRs);
statsFromRs('50/50 BLEND L7+L3 (TORTURE 2x)', blendTRs);
const l7_3 = simBook(l7W, 'h24', { lev: 3, slotFrac: 0.06, maxConc: 8, maxPer12h: 3, maxTotMargin: 0.48 });
const blend3 = l7_3.drs.map((x, i) => 0.5 * x + 0.5 * r3_3x.drs[i]);
statsFromRs('50/50 BLEND L7+L3 (SAFE 3x)', blend3);

// 4-era yearly breakdown on L7 SAFE 2x, L3 SAFE 2x, and 50/50 BLEND
const d0 = Date.UTC(2021, 0, 1);
for (const [nm, rs] of [['L7 SAFE 2x', r7_2x_safe.drs], ['L3 SAFE 2x', r3_2x.drs], ['50/50 BLEND 2x', blendRs]]) {
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let e = 1; for (let i = 0; i < rs.length; i++) if (new Date(d0 + i * DAY).getUTCFullYear() === y) e *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((e - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  Calendar ${nm.padEnd(18)}: ${yr}`);
}

// 5k paired bootstrap L7+L3 BLEND vs L7 alone & vs L3 alone
let seed = 159159; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const boot = (lbl, ra, rb) => { let wE = 0, wS = 0; const N = ra.length, B = 14; for (let p = 0; p < 5000; p++) { let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0; for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { const a = ra[(i0 + j) % N], b = rb[(i0 + j) % N]; ea *= Math.max(0.01, 1 + a); eb *= Math.max(0.01, 1 + b); sa += a; s2a += a * a; sb += b; s2b += b * b; } } if (ea > eb) wE++; if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wS++; } console.log(`  Boot (5k, B=14d) ${lbl.padEnd(32)}: P(Eq)=${(wE / 50).toFixed(1)}%  P(SR)=${(wS / 50).toFixed(1)}%`); };
boot('BLEND vs L7 alone', blendRs, r7_2x_safe.drs);
boot('BLEND vs L3 alone', blendRs, r3_2x.drs);
console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
