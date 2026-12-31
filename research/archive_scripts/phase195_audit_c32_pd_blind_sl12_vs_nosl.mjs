/**
 * PHASE 195 — C-32 FORENSIC AUDIT: WHY phase187 PD_BLIND=+3.08% vs phase194=-3.86%!
 * Tests 2x2x3 on blind 2022-2024 M5Y (exact rows[i][3] globalLS_ratio + 1h OHLC + funding):
 *   - chgW <= -5% (weekly, phase187) vs chg24 <= -5% (daily, live CORE25!)
 *   - 7d avg fr >= 1bp vs spot fr >= 1bp
 *   - close-to-close NO-SL (36h/48h/96h) vs real 1h SL12/TP25 vs SL15/TP25 vs SL25/TP25 vs SL50/TP25
 *
 * ZERO edits to ANY live file.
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
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const tStat = (a) => (a.length >= 2 && std(a) > 0 ? mean(a) / (std(a) / Math.sqrt(a.length)) : 0);
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
function runEx(kl, fl, eIdx, eTs, ePx, maxH, slF, tpF, slSlip = 0.02, rtFee = 0.40) {
  const sl = slF > 0 ? ePx * (1 + slF) : Infinity, tp = tpF > 0 ? ePx * (1 - tpF) : 0;
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    if (h >= sl) { const xp = Math.max(sl, o) * (1 + slSlip); return Math.max(-100, (ePx - xp) / ePx * 100 + cf * 100 - rtFee); }
    if (tp > 0 && br[3] <= tp) return tpF * 100 + cf * 100 - rtFee;
    if (f + 1 === maxH) { while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; } return Math.max(-100, (ePx - c) / ePx * 100 + cf * 100 - rtFee); }
  }
  return null;
}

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
  let lastW = 0, lastD = 0;
  for (let j = 1; j < rows.length; j++) {
    const dt = String(rows[j][0]), dP = String(rows[j - 1][0]);
    const ts = Date.parse(dt.length === 10 ? `${dt}T00:00:00Z` : dt);
    const tP = Date.parse(dP.length === 10 ? `${dP}T00:00:00Z` : dP);
    if (!Number.isFinite(ts) || ts < Date.UTC(2022, 0, 1) || ts >= Date.UTC(2025, 0, 1)) continue;
    const g0 = +rows[j][3], gP = +rows[j - 1][3], oi0 = +rows[j][4], oiP = +rows[j - 1][4];
    if (!(g0 > 0 && gP > 0 && oi0 > 0 && oiP > 0)) continue;
    const rt0 = (g0 / (1 + g0)) * 100, dr = rt0 - (gP / (1 + gP)) * 100;
    const k = idxM.get(Math.floor(ts / HOUR) * HOUR); if (k === undefined || k < 24 || k >= kl.length - 100) continue;
    const pNow = kl[k][4], pPrev = pxM.get(Math.floor(tP / HOUR) * HOUR), p24 = pxM.get(kl[k][0] - DAY);
    if (!(pNow > 0 && pPrev > 0 && p24 > 0)) continue;
    const chgW = (pNow - pPrev) / pPrev * 100, chg24 = (pNow - p24) / p24 * 100;
    const doC = ((oi0 / pNow) - (oiP / pPrev)) / (oiP / pPrev) * 100;
    let fS = 0, fC = 0, fSpot = 0;
    for (const e of fl) { if (e.t >= kl[k][0] - 7 * DAY && e.t <= kl[k][0]) { fS += e.r; fC++; } if (e.t <= kl[k][0]) fSpot = e.r; }
    const fr7 = fC ? (fS / fC) * 10000 : 0, frS = fSpot * 10000;
    const eb = kl[k + 1]; if (!eb || !(eb[1] > 0)) continue;

    if (doC >= 8 && rt0 >= 60 && dr < 0 && chgW <= -5 && fr7 >= 1 && ts - lastW >= 2 * DAY) {
      lastW = ts;
      push('W_fr7  NO-SL 48h (187)', runEx(kl, fl, k + 1, eb[0], eb[1], 48, 0, 0, 0));
      push('W_fr7  NO-SL 36h', runEx(kl, fl, k + 1, eb[0], eb[1], 36, 0, 0, 0));
      push('W_fr7  SL12/TP25 36h', runEx(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25));
      push('W_fr7  SL15/TP25 36h', runEx(kl, fl, k + 1, eb[0], eb[1], 36, 0.15, 0.25));
      push('W_fr7  SL25/TP25 48h', runEx(kl, fl, k + 1, eb[0], eb[1], 48, 0.25, 0.25));
      push('W_fr7  SL12/TP25 48h', runEx(kl, fl, k + 1, eb[0], eb[1], 48, 0.12, 0.25));
    }
    if (doC >= 8 && rt0 >= 60 && dr < 0 && chg24 <= -5 && frS >= 1 && ts - lastD >= 2 * DAY) {
      lastD = ts;
      push('24_frS NO-SL 36h', runEx(kl, fl, k + 1, eb[0], eb[1], 36, 0, 0, 0));
      push('24_frS NO-SL 48h', runEx(kl, fl, k + 1, eb[0], eb[1], 48, 0, 0, 0));
      push('24_frS SL12/TP25 36h', runEx(kl, fl, k + 1, eb[0], eb[1], 36, 0.12, 0.25));
      push('24_frS SL15/TP25 36h', runEx(kl, fl, k + 1, eb[0], eb[1], 36, 0.15, 0.25));
      push('24_frS SL25/TP25 48h', runEx(kl, fl, k + 1, eb[0], eb[1], 48, 0.25, 0.25));
    }
  }
}));
console.log('=== C-32 FORENSIC AUDIT: BLIND 2022-2024 M5Y (1h OHLC + EXACT FUNDING) ===');
for (const [k, rs] of Object.entries(R)) {
  console.log(`  ${k.padEnd(24)} | n=${String(rs.length).padStart(3)} WR:${(rs.filter((r) => r > 0).length / rs.length * 100).toFixed(1)}% avg:${mean(rs) >= 0 ? '+' : ''}${mean(rs).toFixed(2)}% t=${tStat(rs).toFixed(2)}`);
}
