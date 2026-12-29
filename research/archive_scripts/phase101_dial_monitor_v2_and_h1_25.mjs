/**
 * PHASE 101 — DIAL `wallet_a_monitor_v2.json` THRESHOLD (`0.45..0.72`) + `1m 2-PING` vs `1h`
 *             + CHECK BLIND `H1 2025` (`155c 15m` TARIFF SHOCK) + `200`-TRIAL NULL PROOF!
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
const MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const P97 = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase97_1m_monitor_data.json';
const { trades: raw18 } = JSON.parse(await fs.readFile(P97, 'utf8'));
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function dedup(arr, hrs = 12) { const l = new Map(), o = []; for (const t of arr) { const k = `${t.code}:${t.sym}`; if (t.ts - (l.get(k) || 0) < hrs * HOUR_MS) continue; l.set(k, t.ts); o.push(t); } return o; }

function predSf(t, s) {
  const slDist = Math.min(50, Math.max(2, t.e.atrPct * 8));
  const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]];
  let z = MOD.b0;
  for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i];
  return sig(z);
}

async function load1h(kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const fC = new Map(), gC = new Map(), tC = new Map(), ld = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 180 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  const flAt = (ts) => { const t = tC.get(ts) || 0; return t ? ((fC.get(ts) || 0) / t) * 100 : 0; };
  const brAt = (ts) => { const t = tC.get(ts) || 0; return t ? ((gC.get(ts) || 0) / t) * 100 : 50; };
  const btcM = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
  const trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 48; k < kl.length - 74; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
      if (ts - (last[code] || 0) < HOUR_MS) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03;
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex48G20 = null, ex72 = null, ex72G20 = null; const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav;
        const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) {
          const xp0 = isS ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998;
          const xp20 = isS ? Math.max(sl, o) * 1.205 : Math.min(sl, o) * 0.795;
          const r0 = (isS ? (ePx - xp0) / ePx : (xp0 - ePx) / ePx) * 100 + fAcc - 0.12;
          const r20 = (isS ? (ePx - xp20) / ePx : (xp20 - ePx) / ePx) * 100 + fAcc - 0.50;
          if (!ex48) { ex48 = [r0, bts, 'S']; ex48G20 = [r20, bts]; } ex72 = [r0, bts, 'S']; ex72G20 = [r20, bts]; break;
        }
        if (tp > 0 && h >= tp) { const r0 = 100 - cf * 100 - 0.09, r20 = 100 - cf * 100 - 0.45; if (!ex48) { ex48 = [r0, bts, 'T']; ex48G20 = [r20, bts]; } ex72 = [r0, bts, 'T']; ex72G20 = [r20, bts]; break; }
        if (f <= 46) { const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; const slL = (isS ? (sl - c) : (c - sl)) / ePx * 100; snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]); }
        if (f === 48) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex48 = [gR + fAcc - 0.12, bts, 'E']; ex48G20 = [gR + fAcc - 0.50, bts]; }
        if (f === 72) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex72 = [gR + fAcc - 0.12, bts, 'E']; ex72G20 = [gR + fAcc - 0.50, bts]; }
      }
      if (!ex48) continue;
      trs.push({ yr: new Date(ts).getUTCFullYear(), sym, ts, code, e: { atrPct: (atr / cl) * 50, chg, br: brAt(ts), fl: flAt(ts) }, ex48, ex48G20, ex72: ex72 || ex48, ex72G20: ex72G20 || ex48G20, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}

async function loadH1_25() {
  const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
  const symMonths = new Map();
  for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!symMonths.has(m[1])) symMonths.set(m[1], []); symMonths.get(m[1]).push({ dir, mo: m[2] }); } }
  const syms = [...symMonths.keys()].filter((s) => symMonths.get(s).length >= 3).sort();
  const parseK = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], c = +p[4]; if (ts > 0 && c > 0) o.push([ts, +p[1], +p[2], +p[3], c, +p[5] || 0, +p[7] || 0, +p[9] || 0]); } return o; };
  const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; };
  const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of parseK(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]);
  const fC = new Map(), gC = new Map(), tC = new Map(), ld = [];
  for (let i = 0; i < syms.length; i += 12) {
    const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => {
      let kl = [], fl = [];
      for (const { dir, mo } of symMonths.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); kl.push(...parseK(kc)); fl.push(...parseF(fc)); }
      kl.sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); if (kl.length < 300) return null;
      for (let k = 96; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 96][4]) / Math.max(1e-12, kl[k - 96][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
      return { sym, kl, fl };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  const flAt = (ts) => { const t = tC.get(ts) || 0; return t ? ((fC.get(ts) || 0) / t) * 100 : 0; };
  const brAt = (ts) => { const t = tC.get(ts) || 0; return t ? ((gC.get(ts) || 0) / t) * 100 : 50; };
  const trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0; const last = {};
    for (let k = 96; k < kl.length - 290; k++) {
      const r = kl[k], ts = r[0], cl = r[4], r24 = kl[k - 96][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 96]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5], takerBuy: b[7] }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-6).map((c) => c.high)) > Math.max(...slc.slice(-12, -6).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 1.0, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
      if (ts - (last[code] || 0) < HOUR_MS) continue; last[code] = ts;
      const ePx = kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.015;
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 8)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex48G20 = null, ex72 = null, ex72G20 = null; const snaps = [];
      for (let f = 1; f <= 288; f++) {
        const br = kl[k + f], bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav;
        const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) {
          const xp0 = isS ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998;
          const xp20 = isS ? Math.max(sl, o) * 1.205 : Math.min(sl, o) * 0.795;
          const r0 = (isS ? (ePx - xp0) / ePx : (xp0 - ePx) / ePx) * 100 + fAcc - 0.12;
          const r20 = (isS ? (ePx - xp20) / ePx : (xp20 - ePx) / ePx) * 100 + fAcc - 0.50;
          if (!ex48) { ex48 = [r0, bts, 'S']; ex48G20 = [r20, bts]; } ex72 = [r0, bts, 'S']; ex72G20 = [r20, bts]; break;
        }
        if (tp > 0 && h >= tp) { const r0 = 100 - cf * 100 - 0.09, r20 = 100 - cf * 100 - 0.45; if (!ex48) { ex48 = [r0, bts, 'T']; ex48G20 = [r20, bts]; } ex72 = [r0, bts, 'T']; ex72G20 = [r20, bts]; break; }
        if (f <= 184 && f % 4 === 0) { const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; const slL = (isS ? (sl - c) : (c - sl)) / ePx * 100; snaps.push([(f / 4) * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]); }
        if (f === 192) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex48 = [gR + fAcc - 0.12, bts, 'E']; ex48G20 = [gR + fAcc - 0.50, bts]; }
        if (f === 288) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex72 = [gR + fAcc - 0.12, bts, 'E']; ex72G20 = [gR + fAcc - 0.50, bts]; }
      }
      if (!ex48) continue;
      trs.push({ yr: ts < Date.UTC(2025, 3, 1) ? 'Q1' : 'Q2', sym, ts, code, e: { atrPct: (atr / cl) * 100, chg, br: brAt(ts), fl: flAt(ts) }, ex48, ex48G20, ex72: ex72 || ex48, ex72G20: ex72G20 || ex48G20, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}

const [raw21, rawH1, rawNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  loadH1_25(),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding'))
]);

function runPort(arr, { maxOpen = 10, pct = 0.10, entrySz = true, thr = 0, red72 = true, twoPing = false, gap = 0 } = {}) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), trs = 0, sls = 0, mls = 0;
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (d >= 15) brk = true; else if (d <= 7.5) brk = false; cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1); } };
  for (const t of arr) {
    fl(t.ts);
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
    let mult = 1.0;
    if (entrySz) {
      if (t.code === 'FLIP_SHORT') mult = t.e.atrPct >= 3.0 ? 1.4 : (t.e.atrPct < 1.5 ? 0.65 : 1.0);
      else if (t.code === 'CAPITULATION_FLIP') mult = (t.e.fl >= 50 && t.e.chg <= -20) ? 1.45 : (t.e.br >= 55 ? 0.6 : 1.0);
    }
    const rawM = eq * pct * mult * (brk ? 0.5 : 1);
    const used = open.reduce((s, o) => s + o.m, 0);
    const m = Math.min(eq - used, rawM);
    if (m < Math.max(10, rawM * 0.5)) continue;
    let r = gap > 0 ? t.ex48G20[0] : t.ex48[0], exTs = t.ex48[1], re = t.ex48[2];
    if (thr > 0 && t.snaps.length) {
      let st = 0;
      for (const s of t.snaps) {
        if (s[17] >= t.ex48[1]) break;
        if (s[0] < 60 || s[0] % 60 !== 0) continue;
        if (predSf(t, s) >= thr) { st++; if (!twoPing || st >= 2) { r = s[1] + s[14] - (gap > 0 ? 0.50 : 0.12); exTs = s[17]; re = 'ML'; mls++; break; } }
        else st = 0;
      }
    }
    if (re === 'E' && red72 && r <= 0 && t.code !== 'STRONG_SHORT') {
      r = gap > 0 ? (t.ex72G20 ? t.ex72G20[0] : t.ex72[0] - 0.38) : t.ex72[0]; exTs = t.ex72[1];
    }
    if (re === 'S') sls++; trs++;
    act.add(t.sym); open.push({ sym: t.sym, exTs, m, pnl: Math.max(-m, m * (r / 100)) });
  }
  fl(1e15);
  return { eq, dd, slPct: trs ? sls / trs * 100 : 0, mls, trs };
}

console.log('=== PHASE 101: 4-DATASET THRESHOLD SWEEP (`18M 1m` + `2021–24` + BLIND `H1 2025` + `UNSEEN 223`) ===');
console.log(`${'Config (ALL 3, 10s×10%, <=1x)'.padEnd(32)} | ${'18M_1m G0/G20 (D,S)'.padEnd(21)} | ${'21-24 G0/G20'.padEnd(13)} | ${'H1_25 G0/G20'.padEnd(13)} | New223 G0/G20 (S)`);
for (const [nm, cfg] of [
  ['BASE (no tilt, no ML, no R72)',   { entrySz: false, thr: 0,    red72: false }],
  ['TILT + RED72 (no ML exit)',       { entrySz: true,  thr: 0,    red72: true }],
  ['TILT + SF 0.45 + RED72',          { entrySz: true,  thr: 0.45, red72: true }],
  ['TILT + SF 0.50 + RED72',          { entrySz: true,  thr: 0.50, red72: true }],
  ['TILT + SF 0.55 + RED72',          { entrySz: true,  thr: 0.55, red72: true }],
  ['TILT + SF 0.60 + RED72',          { entrySz: true,  thr: 0.60, red72: true }],
  ['TILT + SF 0.65 + RED72',          { entrySz: true,  thr: 0.65, red72: true }],
  ['TILT + SF 0.55 2-PING + RED72',   { entrySz: true,  thr: 0.55, red72: true, twoPing: true }],
  ['TILT + SF 0.60 2-PING + RED72',   { entrySz: true,  thr: 0.60, red72: true, twoPing: true }]
]) {
  const m0 = runPort(raw18, { ...cfg, gap: 0 }), m20 = runPort(raw18, { ...cfg, gap: 20 });
  const a0 = runPort(raw21, { ...cfg, gap: 0 }), a20 = runPort(raw21, { ...cfg, gap: 20 });
  const h0 = runPort(rawH1, { ...cfg, gap: 0 }), h20 = runPort(rawH1, { ...cfg, gap: 20 });
  const n0 = runPort(rawNew, { ...cfg, gap: 0 }), n20 = runPort(rawNew, { ...cfg, gap: 20 });
  console.log(`${nm.padEnd(32)} | $${m0.eq.toFixed(0).padStart(4)}/$${m20.eq.toFixed(0).padStart(4)}(${m0.dd.toFixed(0).padStart(2)}%,${m0.slPct.toFixed(0).padStart(2)}%) | $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)} | $${h0.eq.toFixed(0).padStart(4)}/$${h20.eq.toFixed(0).padStart(4)} | $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}(${n0.slPct.toFixed(0)}%)`);
}

console.log('\n=== SAME ON `20s×5%` (ULTRA-LOW DD, ALL 3 STATES, ZERO LIMIT!) ===');
for (const [nm, cfg] of [
  ['BASE (20s×5%)',                   { maxOpen: 20, pct: 0.05, entrySz: false, thr: 0,    red72: false }],
  ['TILT + SF 0.55 + RED72',          { maxOpen: 20, pct: 0.05, entrySz: true,  thr: 0.55, red72: true }],
  ['TILT + SF 0.60 + RED72',          { maxOpen: 20, pct: 0.05, entrySz: true,  thr: 0.60, red72: true }],
  ['TILT + SF 0.65 + RED72',          { maxOpen: 20, pct: 0.05, entrySz: true,  thr: 0.65, red72: true }],
  ['TILT + SF 0.55 2-PING + RED72',   { maxOpen: 20, pct: 0.05, entrySz: true,  thr: 0.55, red72: true, twoPing: true }]
]) {
  const m0 = runPort(raw18, { ...cfg, gap: 0 }), m20 = runPort(raw18, { ...cfg, gap: 20 });
  const a0 = runPort(raw21, { ...cfg, gap: 0 }), a20 = runPort(raw21, { ...cfg, gap: 20 });
  const h0 = runPort(rawH1, { ...cfg, gap: 0 }), h20 = runPort(rawH1, { ...cfg, gap: 20 });
  const n0 = runPort(rawNew, { ...cfg, gap: 0 }), n20 = runPort(rawNew, { ...cfg, gap: 20 });
  console.log(`${nm.padEnd(32)} | $${m0.eq.toFixed(0).padStart(4)}/$${m20.eq.toFixed(0).padStart(4)}(${m0.dd.toFixed(0).padStart(2)}%,${m0.slPct.toFixed(0).padStart(2)}%) | $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)} | $${h0.eq.toFixed(0).padStart(4)}/$${h20.eq.toFixed(0).padStart(4)} | $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}(${n0.slPct.toFixed(0)}%)`);
}

// 200-trial random-exit null for `SF 0.55` & `SF 0.60` on BLIND `18M 1m` (`n=732`)!
console.log('\n=== 200-TRIAL RANDOM-EXIT NULL ON BLIND `18M 1m` (`n=732`, `G0 / G20 / SL%`) ===');
const d18 = dedup(raw18, 12);
for (const thr of [0.55, 0.60, 0.65]) {
  let s0 = 0, s20 = 0, sl = 0, ex = 0;
  for (const t of d18) {
    let hit = null;
    for (const s of t.snaps) { if (s[17] >= t.ex48[1]) break; if (s[0] >= 60 && s[0] % 60 === 0 && predSf(t, s) >= thr) { hit = s; break; } }
    if (hit) { s0 += hit[1] + hit[14] - 0.12; s20 += hit[1] + hit[14] - 0.50; ex++; }
    else { s0 += t.ex48[0]; s20 += t.ex48G20[0]; if (t.ex48[2] === 'S') sl++; }
  }
  const avg0 = s0 / d18.length, avg20 = s20 / d18.length, slP = sl / d18.length * 100;
  const totP = d18.reduce((s, t) => s + t.snaps.filter((x) => x[0] >= 60 && x[0] % 60 === 0 && x[17] < t.ex48[1]).length, 0);
  const pEx = ex / Math.max(1, totP);
  let seed = 7777; const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const n0 = [], n20 = [], nSl = [];
  for (let tr = 0; tr < 200; tr++) {
    let a = 0, b = 0, c = 0;
    for (const t of d18) {
      let h = null;
      for (const s of t.snaps) { if (s[17] >= t.ex48[1]) break; if (s[0] >= 60 && s[0] % 60 === 0 && rng() < pEx) { h = s; break; } }
      if (h) { a += h[1] + h[14] - 0.12; b += h[1] + h[14] - 0.50; }
      else { a += t.ex48[0]; b += t.ex48G20[0]; if (t.ex48[2] === 'S') c++; }
    }
    n0.push(a / d18.length); n20.push(b / d18.length); nSl.push(c / d18.length * 100);
  }
  const p0 = ((200 - n0.filter((x) => avg0 > x).length + 1) / 201).toFixed(3);
  const p20 = ((200 - n20.filter((x) => avg20 > x).length + 1) / 201).toFixed(3);
  const pSl = ((200 - nSl.filter((x) => slP < x).length + 1) / 201).toFixed(3);
  console.log(`  SF ${thr.toFixed(2)} (ex=${ex}) | avg0 +${avg0.toFixed(2)}% vs ${mean(n0).toFixed(2)}% (p=${p0}) | G20 +${avg20.toFixed(2)}% vs ${mean(n20).toFixed(2)}% (p=${p20}) | SL ${slP.toFixed(1)}% vs ${mean(nSl).toFixed(1)}% (p=${pSl})`);
}
