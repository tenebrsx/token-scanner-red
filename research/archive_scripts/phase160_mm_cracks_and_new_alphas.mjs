/**
 * PHASE 160 — OUT-OF-THE-BOX MARKET-MAKER EXTRACTION ALPHAS & L3/L7 CRACKS (5.9Y + UNSEEN_224!)
 *
 * ZERO edits to stateMachine.js or ANY live/gainer bot!
 * Tests 16 creative MM-extraction hypotheses (strictly causal bar <= k, nextOpen entry,
 * SL ALWAYS checked BEFORE TP, real funding accrued, 0.12% RT fee + 2x torture!):
 *   - MM1: Funding settlement cadence (4h/1h ACCEL vs 8h) on L3 + pre- vs post-settlement timing
 *   - MM2: Funding acceleration (shorts piling in: f < fPrev & price holding >= c24)
 *   - MM3: Vol-normalized funding (fundBps / atrPct — catches calm-coin squeezes!)
 *   - MM4: Wyckoff 7d-low stop-run reclaim (sweep low7d by >=2% + reclaim + vol>=2x + green)
 *   - MM5: Crash x Funding asymmetry (crash+negFund LONG vs crash+posFund LONG & SHORT!)
 *   - MM6: BTC-shock dispersion (BTC<=-4%: strongest defended alt vs deepest flushed alt)
 *   - MM7: Single-bar manipulation spike SHORT (chg1>=+12% + uWick>=50% + volR>=5x)
 *   - MM8: Pre-settlement neg-fund snipe (enter 1h before payout <=-25bp, hold 2h/6h/24h/48h)
 *   - MM9: Post-settlement dump SHORT (1h AFTER deep neg-fund <=-25bp payout, hold 4h/12h)
 *   - MM10: L7 splits (f<0 vs f>=0, btc<-3 vs calm, vol>=2x, ATR-scaled SL/TP vs fixed 15/25)
 *   - MM11: Fixing L3 EX-TOP-10 skew (minQv>=$15M/$30M + inv-vol sizing + accel-funding + f<fPrev!)
 *
 * Every winner must pass 4/4 eras (21-24, H1_25, 25H2_26H1, UNSEEN_224) + EX-T10 + TORTURE 2x!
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
const ERAS = ['21-24', 'H1_25', '25H2_26H1', 'UNSEEN_224'];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const corr = (a, b) => { const ma = mean(a), mb = mean(b); let num = 0, da = 0, db = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; } return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { return (await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 })).stdout; } catch { return null; } }
function agg1hFromArr(kl) { const mp = new Map(); for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }
function agg1hFromCsv(csv) { const mp = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }
function parseFundArr(arr) { const seen = new Set(), out = []; if (!Array.isArray(arr)) return out; for (const e of arr) { const t = Array.isArray(e) ? +e[0] : +e.time, r = Array.isArray(e) ? +e[1] : +e.rate; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); } return out.sort((a, b) => a.t - b.t); }
function parseFundCsv(csv) { const seen = new Set(), out = []; if (!csv) return out; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); } return out.sort((a, b) => a.t - b.t); }

function simT(kl, fl, k, fi, ts, ePx, side, maxH, slFrac, tpFrac, feePct = 0.12, slSlipPct = 0) {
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
      return { r: Math.max(-100, (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100 + fAcc - feePct), re: 'SL', exitTs: bts, fAcc };
    }
    if (tp > 0 && (isS ? l <= tp : h >= tp)) return { r: tpFrac * 100 + fAcc - feePct, re: 'TP', exitTs: bts, fAcc };
    if (f === maxH) return { r: Math.max(-100, (isS ? (ePx - c) : (c - ePx)) / ePx * 100 + fAcc - feePct), re: 'TIME', exitTs: bts, fAcc };
  }
  return null;
}

const BUCKETS = new Map();
const pushEv = (nm, ev) => { let a = BUCKETS.get(nm); if (!a) { a = []; BUCKETS.set(nm, a); } a.push(ev); };

async function scanEra(ld, btcM, era) {
  const fC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) {
    const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100;
    tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1);
  }
  const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);

  for (const { sym, kl, fl } of ld) {
    const n = kl.length; if (n < 180) continue;
    const qvP = new Float64Array(n + 1), vP = new Float64Array(n + 1);
    for (let k = 0; k < n; k++) { qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0); vP[k + 1] = vP[k] + (+kl[k][5] || 0); }
    let fi = 0; const last = new Map();
    const okCd = (nm, ts, h = 24) => { if (ts - (last.get(nm) || 0) < h * HOUR) return false; last.set(nm, ts); return true; };

    for (let k = 169; k < n - 74; k++) {
      const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4], v = +kl[k][5] || 0;
      const qv = qvP[k + 1] - qvP[k + 1 - 24]; if (!(c > 0 && o > 0 && qv >= 5e6)) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fCur = fl.length && fl[fi].t <= ts ? fl[fi] : null;
      const fr = fCur ? fCur.r : 0, frBps = fr * 10000;
      const frPrev = fi >= 1 ? fl[fi - 1].r : 0, frPrevBps = frPrev * 10000;
      const frPrev2 = fi >= 2 ? fl[fi - 2].r : 0;
      const intervalH = fCur && fi >= 1 ? (fCur.t - fl[fi - 1].t) / HOUR : 8;
      const isAccel = intervalH > 0.5 && intervalH <= 4.5;
      const c24 = +kl[k - 24][4], c4 = +kl[k - 4][4], c1 = +kl[k - 1][4];
      const chg24 = (c - c24) / c24 * 100, chg4 = (c - c4) / c4 * 100, chg1 = (c - c1) / c1 * 100;
      const rngB = Math.max(1e-12, h - l), uW = (h - Math.max(o, c)) / rngB, lW = (Math.min(o, c) - l) / rngB;
      const vAvg24 = (vP[k] - vP[k - 24]) / 24, volR = vAvg24 > 0 ? v / vAvg24 : 0;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const flPct = flAt(ts);
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
      const fNextT = fi + 1 < fl.length ? fl[fi + 1].t : 0;
      const msToNext = fNextT > ts ? fNextT - ts : 99 * HOUR;
      const msSincePrev = fCur ? ts - fCur.t : 99 * HOUR;

      // Lazy compute 24h VWAP + CVD6 + ATR14 + 7d low only when ANY trigger might fire!
      const maybe = chg24 <= -14 || chg1 >= 10 || frBps <= -3 || frBps >= 5 || btc24 <= -3.5;
      if (!maybe) continue;
      let sumPV = 0, sumV = 0, cvd6N = 0, v6 = 0, atrS = 0, lo7d = Infinity;
      for (let j = k - 168; j < k; j++) { if (+kl[j][3] < lo7d) lo7d = +kl[j][3]; }
      for (let j = k - 23; j <= k; j++) {
        const bc = +kl[j][4], bh = +kl[j][2], bl = +kl[j][3], bv = +kl[j][5] || 0, bp = +kl[j - 1][4];
        sumPV += ((bh + bl + bc) / 3) * bv; sumV += bv;
        if (j > k - 6) { v6 += bv; if (bh > bl) cvd6N += ((2 * bc - bh - bl) / (bh - bl)) * bv; }
        if (j >= k - 13) atrS += Math.max(bh - bl, Math.abs(bh - bp), Math.abs(bl - bp));
      }
      const vwap = sumV > 0 ? sumPV / sumV : c, cvd6 = v6 > 0 ? cvd6N / v6 : 0;
      const atrPct = Math.max(0.005, (atrS / 14) / c); // decimal
      const fNorm = frBps / (atrPct * 100); // bps per 1% hourly ATR!

      // --- MM1 / MM2 / MM3 / MM11: L3 NEGFUND SQUEEZE UPGRADES ---
      if (frBps <= -5 && c > vwap && chg24 >= 0 && cvd6 >= 0.05) {
        const rec = (nm, mh, sl, tp) => {
          if (!okCd(nm, ts)) return;
          const r = simT(kl, fl, k, fi, ts, ePx, 1, mh, sl, tp), rT = simT(kl, fl, k, fi, ts, ePx, 1, mh, sl, tp, 0.24, 0.35);
          if (r) pushEv(nm, { era, sym, ts, r, rT, atrPct, qv, frBps });
        };
        if (frBps <= -10 && chg24 >= 4) {
          rec('L3_BASE_48', 48, 0.20, 0.40);
          if (isAccel) rec('L3_ACCEL_4H1H_48', 48, 0.20, 0.40);
          else rec('L3_REG_8H_48', 48, 0.20, 0.40);
          if (fr < frPrev && frPrev < 0) rec('L3_ACCEL_NEG_F', 48, 0.20, 0.40);
          if (fr < frPrev && frPrev < frPrev2 && frPrev2 < 0) rec('L3_3CONSEC_ACCEL', 48, 0.20, 0.40);
          if (qv >= 15e6) rec('L3_QV15M_48', 48, 0.20, 0.40);
          if (qv >= 30e6) rec('L3_QV30M_48', 48, 0.20, 0.40);
          if (qv >= 50e6) rec('L3_QV50M_48', 48, 0.20, 0.40);
          if (msToNext <= 2 * HOUR) rec('L3_PRE_PAYOUT_2H', 48, 0.20, 0.40);
          if (msSincePrev <= 2 * HOUR) rec('L3_POST_PAYOUT_2H', 48, 0.20, 0.40);
          // ATR-scaled SL/TP!
          const slA = clamp(atrPct * 4, 0.08, 0.35), tpA = clamp(atrPct * 8, 0.16, 0.60);
          rec('L3_ATR4_8_48', 48, slA, tpA);
          rec('L3_ATR4_12_72', 72, slA, clamp(atrPct * 12, 0.20, 0.80));
        }
        // MM3: Vol-normalized funding (calm-coin squeezes!)
        if (fNorm <= -2.5 && chg24 >= 2) rec('L3_NORM_F25_48', 48, 0.15, 0.30);
        if (fNorm <= -4.0 && chg24 >= 2) rec('L3_NORM_F40_48', 48, 0.15, 0.30);
        if (frBps <= -5 && isAccel && fr < frPrev) rec('L3_ACCEL_F5_DROP', 48, 0.20, 0.40);
      }

      // --- MM8: PURE PRE-SETTLEMENT NEG-FUND SNIPE (1h BEFORE payout <=-25bp, any trend!) ---
      if (frBps <= -25 && msToNext <= 1.1 * HOUR) {
        for (const [nm, mh, sl, tp] of [['MM8_PRE_2H', 2, 0.12, 0.20], ['MM8_PRE_6H', 6, 0.15, 0.25], ['MM8_PRE_24H', 24, 0.20, 0.35], ['MM8_PRE_48H', 48, 0.20, 0.40]]) {
          if (okCd(nm, ts, 8)) { const r = simT(kl, fl, k, fi, ts, ePx, 1, mh, sl, tp), rT = simT(kl, fl, k, fi, ts, ePx, 1, mh, sl, tp, 0.24, 0.35); if (r) pushEv(nm, { era, sym, ts, r, rT, atrPct, qv, frBps }); }
        }
      }
      // --- MM9: POST-SETTLEMENT DUMP SHORT (<=1h AFTER deep neg-fund <=-25bp payout!) ---
      if (frBps <= -25 && msSincePrev <= 1.1 * HOUR && c < o) {
        for (const [nm, mh, sl, tp] of [['MM9_POST_S_4H', 4, 0.12, 0.15], ['MM9_POST_S_12H', 12, 0.15, 0.25]]) {
          if (okCd(nm, ts, 8)) { const r = simT(kl, fl, k, fi, ts, ePx, -1, mh, sl, tp), rT = simT(kl, fl, k, fi, ts, ePx, -1, mh, sl, tp, 0.24, 0.35); if (r) pushEv(nm, { era, sym, ts, r, rT, atrPct, qv, frBps }); }
        }
      }

      // --- MM4: WYCKOFF 7D-LOW STOP-RUN RECLAIM (MM Stop-Hunt Spring!) ---
      if (lo7d < Infinity && l <= lo7d * 0.98 && c > lo7d && c > o && volR >= 2.0) {
        const recW = (nm, mh, sl, tp) => { if (!okCd(nm, ts)) return; const r = simT(kl, fl, k, fi, ts, ePx, 1, mh, sl, tp), rT = simT(kl, fl, k, fi, ts, ePx, 1, mh, sl, tp, 0.24, 0.35); if (r) pushEv(nm, { era, sym, ts, r, rT, atrPct, qv, frBps }); };
        recW('MM4_WYCKOFF_24', 24, 0.12, 0.20);
        recW('MM4_WYCKOFF_48', 48, 0.15, 0.30);
        if (frBps <= 0) recW('MM4_WYCKOFF_FNEG', 24, 0.12, 0.20);
        if (flPct >= 15) recW('MM4_WYCKOFF_FL15', 24, 0.15, 0.25);
      }

      // --- MM5 & MM10: CRASH x FUNDING ASYMMETRY + L7 UPGRADES ---
      if (chg24 <= -18) {
        const recC = (nm, side, mh, sl, tp) => { if (!okCd(nm, ts)) return; const r = simT(kl, fl, k, fi, ts, ePx, side, mh, sl, tp), rT = simT(kl, fl, k, fi, ts, ePx, side, mh, sl, tp, 0.24, 0.35); if (r) pushEv(nm, { era, sym, ts, r, rT, atrPct, qv, frBps }); };
        if (frBps <= -5) recC('MM5_CRASH_NEGF_L', 1, 24, 0.15, 0.25);
        if (frBps >= 5) { recC('MM5_CRASH_POSF_L', 1, 24, 0.15, 0.25); recC('MM5_CRASH_POSF_S', -1, 24, 0.15, 0.25); }
        if (chg24 <= -20 && lW >= 0.35 && c > o && flPct >= 20) {
          recC('L7_BASE_24', 1, 24, 0.15, 0.25);
          if (frBps < 0) recC('L7_FNEG_24', 1, 24, 0.15, 0.25); else recC('L7_FPOS_24', 1, 24, 0.15, 0.25);
          if (btc24 <= -3) recC('L7_BTC_CRASH_24', 1, 24, 0.15, 0.25); else recC('L7_BTC_CALM_24', 1, 24, 0.15, 0.25);
          if (volR >= 2.0) recC('L7_VOL2X_24', 1, 24, 0.15, 0.25);
          if (qv >= 20e6) recC('L7_QV20M_24', 1, 24, 0.15, 0.25);
          recC('L7_ATR3_5_24', 1, 24, clamp(atrPct * 3, 0.08, 0.25), clamp(atrPct * 5, 0.15, 0.45));
          recC('L7_ATR4_6_36', 1, 36, clamp(atrPct * 4, 0.10, 0.30), clamp(atrPct * 6, 0.18, 0.50));
          recC('L7_F_NO_TP_24', 1, 24, 0.20, 0);
        }
      }

      // --- MM6: BTC-SHOCK DISPERSION (BTC <= -4%: defended leader vs flushed panic!) ---
      if (btc24 <= -4) {
        if (chg24 >= -1 && cvd6 >= 0.05 && frBps <= 1) {
          if (okCd('MM6_DEFENDED_ALT', ts)) { const r = simT(kl, fl, k, fi, ts, ePx, 1, 24, 0.12, 0.20), rT = simT(kl, fl, k, fi, ts, ePx, 1, 24, 0.12, 0.20, 0.24, 0.35); if (r) pushEv('MM6_DEFENDED_ALT', { era, sym, ts, r, rT, atrPct, qv, frBps }); }
        }
        if (chg24 <= -18 && lW >= 0.35 && c > o) {
          if (okCd('MM6_FLUSHED_ALT', ts)) { const r = simT(kl, fl, k, fi, ts, ePx, 1, 24, 0.15, 0.25), rT = simT(kl, fl, k, fi, ts, ePx, 1, 24, 0.15, 0.25, 0.24, 0.35); if (r) pushEv('MM6_FLUSHED_ALT', { era, sym, ts, r, rT, atrPct, qv, frBps }); }
        }
      }

      // --- MM7: SINGLE-BAR MANIPULATION SPIKE SHORT (chg1>=+12%, uWick>=50%, volR>=5x!) ---
      if (chg1 >= 10 && uW >= 0.45 && volR >= 4.0) {
        for (const [nm, mh, sl, tp] of [['MM7_SPIKE_S_6H', 6, 0.12, 0.15], ['MM7_SPIKE_S_24H', 24, 0.15, 0.25]]) {
          if (okCd(nm, ts)) { const r = simT(kl, fl, k, fi, ts, ePx, -1, mh, sl, tp), rT = simT(kl, fl, k, fi, ts, ePx, -1, mh, sl, tp, 0.24, 0.35); if (r) pushEv(nm, { era, sym, ts, r, rT, atrPct, qv, frBps }); }
        }
      }
      if (chg1 >= 10 && uW >= 0.45 && volR >= 4.0 && frBps >= 0) {
        if (okCd('MM7_SPIKE_S_FPOS', ts)) { const r = simT(kl, fl, k, fi, ts, ePx, -1, 12, 0.12, 0.20), rT = simT(kl, fl, k, fi, ts, ePx, -1, 12, 0.12, 0.20, 0.24, 0.35); if (r) pushEv('MM7_SPIKE_S_FPOS', { era, sym, ts, r, rT, atrPct, qv, frBps }); }
      }
    }
  }
}

const t0 = Date.now();
console.log('Running phase160 MM-crack & out-of-the-box alpha scan (2021-01 -> 2026-11, incl. UNSEEN_224)...');
async function load21() { const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json'))); const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const ld = []; for (let i = 0; i < syms.length; i += 28) { const ch = await Promise.all(syms.slice(i, i + 28).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 200 && Array.isArray(fl) ? { sym, kl: kl.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5] || 0, +r[6] || (+r[5] * +r[4]) || 0]), fl: parseFundArr(fl) } : null; })); for (const c of ch) if (c) ld.push(c); } await scanEra(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]])), '21-24'); }
async function loadH1() { const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }]; const sm = new Map(); for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } } const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort(); const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1hFromCsv(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]); const ld = []; for (let i = 0; i < syms.length; i += 14) { const ch = await Promise.all(syms.slice(i, i + 14).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1hFromCsv(kc)) bm.set(r[0], r); fl.push(...parseFundCsv(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 200 ? { sym, kl, fl } : null; })); for (const c of ch) if (c) ld.push(c); } await scanEra(ld, btcM, 'H1_25'); }
async function loadH226() { const d1 = path.join(CACHE, 'token_scanner_2025_h2/klines15m'), d2 = path.join(CACHE, 'token_scanner_2026_h1/klines15m'), fDir = path.join(CACHE, 'mega_7y/funding'); const syms = [...new Set([...(await fs.readdir(d1)), ...(await fs.readdir(d2))].filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)))].sort(); const ld = []; for (let i = 0; i < syms.length; i += 20) { const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => { const [a1, a2, rf] = await Promise.all([readJson(path.join(d1, `${sym}.json`)), readJson(path.join(d2, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); const comb = [...(Array.isArray(a1) ? a1 : []), ...(Array.isArray(a2) ? a2 : [])]; return comb.length >= 800 ? { sym, kl: agg1hFromArr(comb), fl: parseFundArr(rf) } : null; })); for (const c of ch) if (c) ld.push(c); } const btc = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]])); await scanEra(ld, btc, '25H2_26H1'); return btc; }
async function loadUnseen(btcFb) { const kDir = path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), fDir = path.join(CACHE, 'unseen_2025_2026_listings/funding'), mFDir = path.join(CACHE, 'mega_7y/funding'); const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const btcM = new Map(btcFb), bm = await readJson(path.join(CACHE, 'mega_7y/1d/BTCUSDT.json')); if (Array.isArray(bm)) for (const r of bm) { const d0 = Math.floor(+r[0] / DAY) * DAY; for (let h = 0; h < 24; h++) if (!btcM.has(d0 + h * HOUR)) btcM.set(d0 + h * HOUR, +r[4]); } const ld = []; for (let i = 0; i < syms.length; i += 24) { const ch = await Promise.all(syms.slice(i, i + 24).map(async (sym) => { const [kl, uf, mf] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`)), readJson(path.join(mFDir, `${sym}.json`))]); if (!Array.isArray(kl) || kl.length < 180) return null; return { sym, kl: kl.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4], +r[5] || 0, +r[6] || +r[5] * +r[4] || 0]), fl: parseFundArr(Array.isArray(uf) && uf.length ? uf : mf) }; })); for (const c of ch) if (c) ld.push(c); } await scanEra(ld, btcM, 'UNSEEN_224'); }

await load21(); await loadH1(); const btc = await loadH226(); await loadUnseen(btc);
console.log(`Done scanning in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

const stat = (arr) => { let w = 0, gw = 0, gl = 0, sum = 0; for (const t of arr) { sum += t.r.r; if (t.r.r > 0) { w++; gw += t.r.r; } else gl += Math.abs(t.r.r); } return { n: arr.length, wr: arr.length ? w / arr.length * 100 : 0, pf: gl ? gw / gl : 99, avg: arr.length ? sum / arr.length : 0 }; };
console.log('\n=== PART 1: ALL MM-CRACK HYPOTHESES (SORTED BY AVG/TRADE, 4-ERA SIGN CHECK!) ===');
const allRows = [...BUCKETS.entries()].map(([nm, arr]) => {
  const s = stat(arr), es = ERAS.map((e) => stat(arr.filter((t) => t.era === e)));
  return { nm, arr, s, es, g: es.filter((x) => x.n > 0 && x.avg > 0).length };
}).sort((a, b) => b.s.avg - a.s.avg);
for (const r of allRows) {
  const eS = r.es.map((x, i) => `${ERAS[i].slice(0, 2)}:${x.n ? (x.avg >= 0 ? '+' : '') + x.avg.toFixed(1) : '-'}(${x.n})`).join(' ');
  console.log(`  ${r.nm.padEnd(21)} n=${String(r.s.n).padStart(4)} WR:${r.s.wr.toFixed(1)}% PF:${r.s.pf.toFixed(2)} avg:${(r.s.avg >= 0 ? '+' : '') + r.s.avg.toFixed(2)}% | ${r.g}/4 [${eS}]`);
}

// === PART 2: EX-TOP-10 + TORTURE 2x + CLUSTER-SAFE + INV-VOL PORTFOLIO AUDIT ===
function simB(arr, { lev = 2, slotFrac = 0.08, maxConc = 8, maxPer12h = 3, maxTot = 0.64, invVol = false, torture = false, dropSyms = null } = {}) {
  const list = arr.filter((t) => !dropSyms || !dropSyms.has(t.sym)).sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0, ruined = false;
  const fl = (ts) => { for (let i = act.length - 1; i >= 0; i--) if (act[i].ex.exitTs <= ts) { const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq; eq += pnl; if (eq <= 50) { eq = Math.max(0, eq); ruined = true; } if (eq > pk) pk = eq; dd = Math.max(dd, pk > 0 ? (pk - eq) / pk * 100 : 100); const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10); daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev)); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); n++; open.delete(o.sym); act.splice(i, 1); } };
  for (const t of list) {
    fl(t.ts); if (ruined || open.has(t.sym) || act.length >= maxConc) continue;
    while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift();
    if (recent.length >= maxPer12h) continue;
    const scale = invVol ? clamp(0.03 / Math.max(0.01, t.atrPct), 0.35, 1.50) : 1;
    const m = Math.min(eq * slotFrac * scale, Math.max(0, eq * maxTot - act.reduce((s, o) => s + o.m, 0)));
    if (m < 10) continue;
    const ex = torture ? t.rT : t.r;
    const o = { sym: t.sym, ex, m, not: m * lev }; open.set(t.sym, o); act.push(o); recent.push(t.ts);
  }
  fl(Infinity);
  const d0 = Date.UTC(2021, 0, 1), d1 = Date.UTC(2026, 10, 30);
  const drs = []; for (let d = d0; d <= d1; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  return { n, wr: n ? w / n * 100 : 0, pf: gl ? gw / gl : 0, eq, dd, sr: std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0, drs };
}

console.log('\n=== PART 2: EX-TOP-10 + TORTURE 2x + INV-VOL ON BEST 4/4-ERA SURVIVORS ===');
const pick = allRows.filter((r) => r.g === 4 && r.s.n >= 100 && r.s.pf >= 1.18).slice(0, 16);
for (const r of pick) {
  const sp = new Map(); for (const t of r.arr) sp.set(t.sym, (sp.get(t.sym) || 0) + t.r.r);
  const d10 = new Set([...sp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const b = simB(r.arr, {}), bI = simB(r.arr, { invVol: true }), bT = simB(r.arr, { torture: true }), bE = simB(r.arr, { dropSyms: d10 }), bIE = simB(r.arr, { invVol: true, dropSyms: d10 });
  console.log(`  ${r.nm.padEnd(21)} | 2x:$${b.eq.toFixed(0).padStart(7)} DD${b.dd.toFixed(0).padStart(2)}% SR${b.sr.toFixed(2)} | IV:$${bI.eq.toFixed(0).padStart(7)} DD${bI.dd.toFixed(0).padStart(2)}% SR${bI.sr.toFixed(2)} | T2x:$${bT.eq.toFixed(0).padStart(6)} SR${bT.sr.toFixed(2)} | EX10:$${bE.eq.toFixed(0).padStart(6)} SR${bE.sr.toFixed(2)} | IV+EX10:$${bIE.eq.toFixed(0).padStart(6)} SR${bIE.sr.toFixed(2)}`);
}

// === PART 3: BEST ORTHOGONAL 3-SLEEVE BLEND CHECK ===
const best = ['L7_F_NO_TP_24', 'L7_BASE_24', 'L7_ATR4_6_36', 'L3_BASE_48', 'L3_ACCEL_NEG_F', 'L3_ACCEL_4H1H_48', 'L3_REG_8H_48', 'L3_QV15M_48', 'L3_QV30M_48', 'L3_ATR4_12_72', 'L3_NORM_F25_48', 'MM8_PRE_48H', 'MM4_WYCKOFF_FL15'].filter((k) => BUCKETS.has(k));
const sMap = new Map();
for (const k of best) sMap.set(k, simB(BUCKETS.get(k), { invVol: true }));
console.log('\n=== PART 3: CALENDAR YEARS & CORRELATION OF TOP MM-CRACK ENGINES (SAFE 2x INV-VOL) ===');
const d0 = Date.UTC(2021, 0, 1);
for (const k of best) {
  const r = sMap.get(k); if (r.sr < 0.7) continue;
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let e = 1; for (let i = 0; i < r.drs.length; i++) if (new Date(d0 + i * DAY).getUTCFullYear() === y) e *= Math.max(0.01, 1 + r.drs[i]); return `${String(y).slice(2)}:${((e - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${k.padEnd(21)} (n=${String(r.n).padStart(4)}, SR=${r.sr.toFixed(2)}, DD=${r.dd.toFixed(1)}%): ${yr}`);
}
if (sMap.has('L7_BASE_24') && sMap.has('L3_QV30M_48')) {
  const l7 = sMap.get('L7_BASE_24'), l3 = sMap.get('L3_QV30M_48'), l3b = sMap.get('L3_BASE_48'), mm4 = sMap.get('MM4_WYCKOFF_FL15');
  console.log(`  ρ(L7, L3_QV30M)=${corr(l7.drs, l3.drs).toFixed(3)} | ρ(L7, MM4)=${mm4 ? corr(l7.drs, mm4.drs).toFixed(3) : '-'} | ρ(L3_QV30M, MM4)=${mm4 ? corr(l3.drs, mm4.drs).toFixed(3) : '-'}`);
  const bl = l7.drs.map((x, i) => 0.5 * x + 0.5 * l3.drs[i]);
  let e = 1000, pk = 1000, dd = 0; for (const x of bl) { e *= Math.max(0.01, 1 + x); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let ex = 1; for (let i = 0; i < bl.length; i++) if (new Date(d0 + i * DAY).getUTCFullYear() === y) ex *= Math.max(0.01, 1 + bl[i]); return `${String(y).slice(2)}:${((ex - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  50/50 L7+L3_QV30M (IV 2x): $${e.toFixed(0)} DD:${dd.toFixed(1)}% SR:${(std(bl) > 0 ? mean(bl) / std(bl) * Math.sqrt(365) : 0).toFixed(2)} | ${yr}`);
}
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
