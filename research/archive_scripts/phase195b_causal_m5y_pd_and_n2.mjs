/**
 * PHASE 195b — STRICTLY CAUSAL `metrics_5y_weekly` AUDIT (`tNow + 24h`, AFTER full-day dStr ends!)
 *
 * `metrics_5y_weekly` rows store the FULL-DAY MEAN (`00:00Z..23:55Z`) of date `dStr`.
 * Therefore the FIRST strictly causal entry bar is `dStr+1d 00:00Z` (`tNow + DAY`)!
 * Tests BOTH:
 *   1) `PD_dR<0` (chW/ch24 <= -5, dOiW >= 8, rt0 >= 60, dRetW < 0, fr >= 1) — NO-SL 48h vs real 1h SL12/TP25 36h/48h/96h!
 *   2) `N2_dR0` (ch24 <= -15, fr <= -2, fl >= 20, dRetW < 0 vs dRetW >= 0) — real 1h SL16/TP35 72h!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const A1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const M5Y_DIR = path.join(CACHE, 'frontier_data/metrics_5y_weekly');
const sStart = Date.UTC(2022, 0, 1), sEnd = Date.UTC(2025, 0, 1);
const TOTAL_H = Math.ceil((sEnd + 10 * DAY - sStart) / HOUR), hIdx = (ts) => Math.floor((ts - sStart) / HOUR);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tStat = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0);
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function runEx(kl, fl, eIdx, eTs, ePx, dir, maxH, slF, tpF, slSlip = 0.02, rtFee = 0.40) {
  const sl = slF > 0 ? (dir > 0 ? ePx * (1 - slF) : ePx * (1 + slF)) : (dir > 0 ? -1 : Infinity);
  const tp = tpF > 0 ? (dir > 0 ? ePx * (1 + tpF) : ePx * (1 - tpF)) : (dir > 0 ? Infinity : -1);
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fA = (dir > 0 ? -cf : cf) * 100;
    if (dir > 0 ? l <= sl : h >= sl) { const xp = (dir > 0 ? Math.min(sl, o) : Math.max(sl, o)) * (dir > 0 ? (1 - slSlip) : (1 + slSlip)); return Math.max(-100, (dir > 0 ? (xp - ePx) : (ePx - xp)) / ePx * 100 + fA - rtFee); }
    if (dir > 0 ? h >= tp : l <= tp) return tpF * 100 + fA - rtFee;
    if (f + 1 === maxH) { while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; } return Math.max(-100, (dir > 0 ? (c - ePx) : (ePx - c)) / ePx * 100 + (dir > 0 ? -cf : cf) * 100 - rtFee); }
  }
  return null;
}

// Quick breadth for N2_dR0 check
const tot = new Int16Array(TOTAL_H), flA = new Int16Array(TOTAL_H), grA = new Int16Array(TOTAL_H);
const aFiles = (await fs.readdir(A1H)).filter((f) => f.endsWith('.json'));
for (let i = 0; i < aFiles.length; i += 30) await Promise.all(aFiles.slice(i, i + 30).map(async (f) => {
  const sym = f.replace('.json', ''); if (sym === 'BTCUSDT' || isExcludedResMomSymbol(sym)) return;
  const raw = await readJson(path.join(A1H, f)); if (!Array.isArray(raw)) return;
  const p = new Float32Array(TOTAL_H);
  for (const r of raw) { const j = hIdx(+r[0]); if (j >= 0 && j < TOTAL_H) p[j] = +r[4]; }
  for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { tot[j]++; const ch = (p[j] - p[j - 24]) / p[j - 24]; if (ch <= -0.08) flA[j]++; if (ch > 0) grA[j]++; }
}));

const files = (await fs.readdir(M5Y_DIR)).filter((f) => f.endsWith('.json'));
const R = {};
const push = (k, v) => { if (Number.isFinite(v)) (R[k] ||= []).push(v); };

for (let i = 0; i < files.length; i += 25) await Promise.all(files.slice(i, i + 25).map(async (f) => {
  const sym = f.replace('.json', ''); if (sym === 'BTCUSDT' || isExcludedResMomSymbol(sym)) return;
  const rows = await readJson(path.join(M5Y_DIR, f)); if (!Array.isArray(rows) || rows.length < 10) return;
  const rawKl = await readJson(path.join(A1H, `${sym}.json`)); if (!Array.isArray(rawKl) || rawKl.length < 300) return;
  const kl = rawKl.map((r) => [+r[0], +r[1], +r[2], +r[3], +r[4]]).sort((a, b) => a[0] - b[0]);
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const pxM = new Map(), idxM = new Map(); for (let k = 0; k < kl.length; k++) { pxM.set(kl[k][0], kl[k][4]); idxM.set(kl[k][0], k); }
  for (let j = 1; j < rows.length; j++) {
    const dt = String(rows[j][0]), dP = String(rows[j - 1][0]);
    const tDayStart = Date.parse(`${dt.slice(0, 10)}T00:00:00Z`), tPrevStart = Date.parse(`${dP.slice(0, 10)}T00:00:00Z`);
    const tCausal = tDayStart + DAY; // STRICTLY AFTER full-day dStr ends!
    if (!Number.isFinite(tCausal) || tCausal < sStart || tCausal >= sEnd) continue;
    const g0 = +rows[j][3], gP = +rows[j - 1][3], oi0 = +rows[j][4], oiP = +rows[j - 1][4];
    if (!(g0 > 0 && gP > 0 && oi0 > 0 && oiP > 0)) continue;
    const rt0 = (g0 / (1 + g0)) * 100, dr = rt0 - (gP / (1 + gP)) * 100;
    const k = idxM.get(tCausal); if (k === undefined || k < 24 || k >= kl.length - 100) continue;
    const pNow = kl[k][4], pPrev = pxM.get(tPrevStart + DAY), p24 = pxM.get(tCausal - DAY);
    if (!(pNow > 0 && pPrev > 0 && p24 > 0)) continue;
    const chgW = (pNow - pPrev) / pPrev * 100, chg24 = (pNow - p24) / p24 * 100;
    const doC = ((oi0 / pNow) - (oiP / pPrev)) / (oiP / pPrev) * 100;
    let fS = 0, fC = 0, fSpot = 0;
    for (const e of fl) { if (e.t >= tCausal - 7 * DAY && e.t <= tCausal) { fS += e.r; fC++; } if (e.t <= tCausal) fSpot = e.r; }
    const fr7 = fC ? (fS / fC) * 10000 : 0, frS = fSpot * 10000;
    const bi = hIdx(tCausal), fv = tot[bi] > 0 ? flA[bi] / tot[bi] * 100 : 0, gv = tot[bi] > 0 ? grA[bi] / tot[bi] * 100 : 50;
    const eb = kl[k]; // open of dStr+1d 00:00Z (strictly after dStr ends!)
    if (!(eb && eb[1] > 0)) continue;

    // 1) PD_dR<0 strictly causal!
    if (doC >= 8 && rt0 >= 60 && dr < 0 && chgW <= -5 && fr7 >= 1) {
      push('PD_W  NO-SL 48h (==187)', runEx(kl, fl, k, eb[0], eb[1], -1, 48, 0, 0, 0));
      push('PD_W  SL12/TP25 36h', runEx(kl, fl, k, eb[0], eb[1], -1, 36, 0.12, 0.25));
      push('PD_W  SL12/TP25 48h', runEx(kl, fl, k, eb[0], eb[1], -1, 48, 0.12, 0.25));
      push('PD_W  SL15/TP30 96h', runEx(kl, fl, k, eb[0], eb[1], -1, 96, 0.15, 0.30));
      if (gv >= 25) push('PD_W  gr>=25 SL12 36h', runEx(kl, fl, k, eb[0], eb[1], -1, 36, 0.12, 0.25));
    }
    if (doC >= 8 && rt0 >= 60 && dr < 0 && chg24 <= -5 && frS >= 1) {
      push('PD_24 NO-SL 36h', runEx(kl, fl, k, eb[0], eb[1], -1, 36, 0, 0, 0));
      push('PD_24 SL12/TP25 36h', runEx(kl, fl, k, eb[0], eb[1], -1, 36, 0.12, 0.25));
      push('PD_24 SL12/TP25 48h', runEx(kl, fl, k, eb[0], eb[1], -1, 48, 0.12, 0.25));
      if (gv >= 25) push('PD_24 gr>=25 SL12 36h', runEx(kl, fl, k, eb[0], eb[1], -1, 36, 0.12, 0.25));
    }
    // 2) N2_dR0 strictly causal!
    if (chg24 <= -15 && fv >= 20) {
      push(dr < 0 ? 'N2_ALL_ch15 dRetW<0' : 'N2_ALL_ch15 dRetW>=0', runEx(kl, fl, k, eb[0], eb[1], 1, 72, 0.16, 0.35));
      if (frS <= -2) push(dr < 0 ? 'N2_fr-2 dRetW<0' : 'N2_fr-2 dRetW>=0', runEx(kl, fl, k, eb[0], eb[1], 1, 72, 0.16, 0.35));
    }
  }
}));
console.log('=== PHASE 195b: STRICTLY CAUSAL tNow+24h M5Y (2022-2024, REAL 1h OHLC + FUNDING!) ===');
for (const [k, rs] of Object.entries(R)) {
  console.log(`  ${k.padEnd(24)} | n=${String(rs.length).padStart(3)} WR:${(rs.filter((r) => r > 0).length / rs.length * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)}`);
}
