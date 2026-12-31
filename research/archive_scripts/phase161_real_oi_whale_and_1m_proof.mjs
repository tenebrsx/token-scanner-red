/**
 * PHASE 161 — REAL OI + WHALE/RETAIL POSITIONING CRACKS & 1m INTRABAR WICK PROOF (12M: 25H2 + 26H1)
 *
 * ZERO edits to stateMachine.js or ANY live/gainer bot!
 * Uses REAL institutional-grade Binance data on disk:
 *   - token_scanner_2025_h2 (160 coins: 15m klines, oi1h, whale1h, retail1h, chunks_1m/*.gz)
 *   - token_scanner_2026_h1 (175 coins: 15m klines, oi1h, whale1h, retail1h, chunks_1m/*.gz)
 *   - mega_7y/funding (deduped exact timestamps!)
 *
 * Split STRICTLY into H2 2025 (2025-07..12) vs H1 2026 (2026-01..06) + 1m intrabar wick parity!
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const H2 = path.join(CACHE, 'token_scanner_2025_h2'), H1 = path.join(CACHE, 'token_scanner_2026_h1');
const FDIR = path.join(CACHE, 'mega_7y/funding');
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function agg1h(kl) { const mp = new Map(); for (const r of kl) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }
function parseFund(arr) { const seen = new Set(), out = []; if (!Array.isArray(arr)) return out; for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); } return out.sort((a, b) => a.t - b.t); }
function simH(kl, fl, k, fi, ts, ePx, side, maxH, slFrac, tpFrac, feePct = 0.12, slSlipPct = 0) {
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

const t0 = Date.now();
const sSet = new Set([...(await fs.readdir(path.join(H2, 'klines15m'))), ...(await fs.readdir(path.join(H1, 'klines15m')))].filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)));
const syms = [...sSet].sort();
console.log(`Loading ${syms.length} coins (12M 15m->1h + REAL oi1h/whale1h/retail1h + funding)...`);
const loaded = [];
for (let i = 0; i < syms.length; i += 20) {
  const ch = await Promise.all(syms.slice(i, i + 20).map(async (sym) => {
    const [k2, k1, m2, m1, rf] = await Promise.all([
      readJson(path.join(H2, 'klines15m', `${sym}.json`)), readJson(path.join(H1, 'klines15m', `${sym}.json`)),
      readJson(path.join(H2, 'metrics_h2_2025', `${sym}.json`)), readJson(path.join(H1, 'metrics_h1', `${sym}.json`)),
      readJson(path.join(FDIR, `${sym}.json`)),
    ]);
    const comb = [...(Array.isArray(k2) ? k2 : []), ...(Array.isArray(k1) ? k1 : [])];
    if (comb.length < 1500) return null;
    const oi = { ...(m2?.oi1h || {}), ...(m1?.oi1h || {}) };
    const wh = { ...(m2?.whale1h || {}), ...(m1?.whale1h || {}) };
    const rt = { ...(m2?.retail1h || {}), ...(m1?.retail1h || {}) };
    if (Object.keys(oi).length < 500) return null;
    return { sym, kl: agg1h(comb), oi, wh, rt, fl: parseFund(rf) };
  }));
  for (const c of ch) if (c) loaded.push(c);
}
console.log(`Loaded ${loaded.length} coins with REAL OI/whale/retail (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

const fC = new Map(), tC = new Map();
for (const { kl } of loaded) for (let k = 24; k < kl.length; k++) {
  const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100;
  tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1);
}
const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
const btcM = new Map((loaded.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [r[0], r[4]]));

const B = new Map();
const push = (nm, x) => { let a = B.get(nm); if (!a) { a = []; B.set(nm, a); } a.push(x); };
const HALF_MS = Date.UTC(2026, 0, 1);

for (const { sym, kl, oi, wh, rt, fl } of loaded) {
  const n = kl.length; let fi = 0; const last = new Map();
  const ok = (nm, ts) => { if (ts - (last.get(nm) || 0) < 24 * HOUR) return false; last.set(nm, ts); return true; };
  for (let k = 48; k < n - 50; k++) {
    const ts = +kl[k][0], o = +kl[k][1], h = +kl[k][2], l = +kl[k][3], c = +kl[k][4];
    if (!(c > 0 && o > 0 && ts >= Date.UTC(2025, 6, 1) && ts <= Date.UTC(2026, 5, 30, 23))) continue;
    const oi0 = +oi[ts], oi4 = +oi[ts - 4 * HOUR], oi24 = +oi[ts - DAY];
    const wh0 = +wh[ts], rt0 = +rt[ts], rt24 = +rt[ts - DAY];
    if (!(oi0 > 0)) continue;
    const oi4p = oi4 > 0 ? (oi0 - oi4) / oi4 * 100 : NaN;
    const oi24p = oi24 > 0 ? (oi0 - oi24) / oi24 * 100 : NaN;
    const rtChg = rt24 > 0 && rt0 > 0 ? rt0 - rt24 : NaN;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0, frBps = fr * 10000;
    const chg24 = (c - +kl[k - 24][4]) / +kl[k - 24][4] * 100;
    const rngB = Math.max(1e-12, h - l), lW = (Math.min(o, c) - l) / rngB, uW = (h - Math.max(o, c)) / rngB;
    const flPct = flAt(ts), bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0, btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
    const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
    const half = ts < HALF_MS ? 'H2_25' : 'H1_26';

    // Quick VWAP + CVD6 lazy check
    const rec = (nm, side, mh, sl, tp) => {
      if (!ok(nm, ts)) return;
      const r = simH(kl, fl, k, fi, ts, ePx, side, mh, sl, tp);
      if (r) push(nm, { sym, ts, half, side, ePx, mh, sl, tp, r, oi4p, oi24p, wh0, rt0, frBps, fEntryTs: ts });
    };

    // 1. L7_BTC_CALM_24 + REAL OI/WHALE/RETAIL FILTERS
    if (chg24 <= -20 && lW >= 0.35 && c > o && flPct >= 20) {
      rec('L7_ALL_24', 1, 24, 0.15, 0.25);
      if (btc24 > -3) rec('L7_BTC_CALM_24', 1, 24, 0.15, 0.25);
      if (Number.isFinite(oi4p) && oi4p <= -5) rec('L7_OI4_FLUSH5', 1, 24, 0.15, 0.25);
      if (Number.isFinite(oi24p) && oi24p <= -10) rec('L7_OI24_FLUSH10', 1, 24, 0.15, 0.25);
      if (Number.isFinite(oi24p) && oi24p > 0) rec('L7_OI24_RISING', 1, 24, 0.15, 0.25);
      if (wh0 >= 1.25 && rt0 > 0 && rt0 <= 50) rec('L7_WHALE_BUY', 1, 24, 0.15, 0.25);
      if (rt0 >= 65) rec('L7_RETAIL_TRAP65', 1, 24, 0.15, 0.25);
    }

    // 2. L3_NEGFUND_SQUEEZE + REAL OI/WHALE/RETAIL FILTERS
    if (frBps <= -10 && chg24 >= 4) {
      let sumPV = 0, sumV = 0, cvd6N = 0, v6 = 0;
      for (let j = k - 23; j <= k; j++) { const bc = +kl[j][4], bh = +kl[j][2], bl = +kl[j][3], bv = +kl[j][5] || 0; sumPV += ((bh + bl + bc) / 3) * bv; sumV += bv; if (j > k - 6) { v6 += bv; if (bh > bl) cvd6N += ((2 * bc - bh - bl) / (bh - bl)) * bv; } }
      const vwap = sumV > 0 ? sumPV / sumV : c, cvd6 = v6 > 0 ? cvd6N / v6 : 0;
      if (c > vwap && cvd6 >= 0.05) {
        rec('L3_BASE_48', 1, 48, 0.20, 0.40);
        if (Number.isFinite(oi24p) && oi24p >= 5) rec('L3_OI24_UP5', 1, 48, 0.20, 0.40);
        if (Number.isFinite(oi24p) && oi24p >= 15) rec('L3_OI24_UP15', 1, 48, 0.20, 0.40);
        if (Number.isFinite(oi24p) && oi24p < 0) rec('L3_OI24_DOWN', 1, 48, 0.20, 0.40);
        if (rt0 > 0 && rt0 <= 45) rec('L3_RET_SHORT45', 1, 48, 0.20, 0.40);
        if (rt0 >= 55) rec('L3_RET_LONG55', 1, 48, 0.20, 0.40);
        if (wh0 >= 1.15 && rt0 > 0 && rt0 <= 50) rec('L3_WHALE_GT_RET', 1, 48, 0.20, 0.40);
      }
    }

    // 3. BRAND-NEW INSTITUTIONAL OI + WHALE/RETAIL SIGNALS!
    if (chg24 >= 12 && rt0 >= 65 && wh0 > 0 && wh0 <= 0.95 && Number.isFinite(oi24p) && oi24p >= 10 && frBps >= 1) {
      rec('NEW_WHALE_TRAP_S_24', -1, 24, 0.15, 0.25);
      rec('NEW_WHALE_TRAP_S_48', -1, 48, 0.20, 0.35);
    }
    if (chg24 <= -8 && wh0 >= 1.30 && rt0 > 0 && rt0 <= 45 && Number.isFinite(oi4p) && oi4p <= 0) {
      rec('NEW_WHALE_ACCUM_L_24', 1, 24, 0.15, 0.25);
      rec('NEW_WHALE_ACCUM_L_48', 1, 48, 0.20, 0.35);
    }
    if (chg24 >= 15 && Number.isFinite(oi4p) && oi4p <= -5 && frBps >= 0 && c < o) {
      rec('NEW_HOLLOW_PUMP_S_24', -1, 24, 0.15, 0.25);
    }
    if (Number.isFinite(oi24p) && oi24p >= 15 && rt0 > 0 && rt0 <= 40 && frBps <= -2) {
      rec('NEW_SQZ_IGNITE_L_48', 1, 48, 0.20, 0.40);
      rec('NEW_SQZ_IGNITE_L_24', 1, 24, 0.15, 0.25);
    }
    if (Number.isFinite(oi24p) && oi24p <= -18 && chg24 <= -10 && c > o) {
      rec('NEW_RETAIL_FLUSH_L_24', 1, 24, 0.15, 0.25);
      rec('NEW_RETAIL_FLUSH_L_48', 1, 48, 0.20, 0.40);
    }
    if (rt0 >= 75 && chg24 >= 15 && frBps >= 3 && uW >= 0.30 && c < o) {
      rec('NEW_RET75_TOP_S_24', -1, 24, 0.15, 0.25);
    }
    if (rt0 >= 75 && Number.isFinite(oi24p) && oi24p >= 10 && frBps >= 2) {
      rec('NEW_RET75_OI_S_48', -1, 48, 0.20, 0.30);
    }
    if (rt0 > 0 && rt0 <= 35 && Number.isFinite(rtChg) && rtChg <= -5 && frBps <= -5) {
      rec('NEW_RET_PANIC_S_L48', 1, 48, 0.20, 0.40);
    }
  }
}

const st = (arr) => { let w = 0, gw = 0, gl = 0, s = 0; for (const t of arr) { s += t.r.r; if (t.r.r > 0) { w++; gw += t.r.r; } else gl += Math.abs(t.r.r); } return { n: arr.length, wr: arr.length ? w / arr.length * 100 : 0, pf: gl ? gw / gl : 99, avg: arr.length ? s / arr.length : 0 }; };
console.log('\n=== PART 1: REAL OI + WHALE/RETAIL LEADERBOARD (12M: H2_25 vs H1_26 OOS!) ===');
const rows = [...B.entries()].map(([nm, arr]) => ({ nm, arr, s: st(arr), h2: st(arr.filter((x) => x.half === 'H2_25')), h1: st(arr.filter((x) => x.half === 'H1_26')) })).sort((a, b) => b.s.avg - a.s.avg);
for (const r of rows) {
  const g2 = (r.h2.n && r.h2.avg > 0 ? 1 : 0) + (r.h1.n && r.h1.avg > 0 ? 1 : 0);
  console.log(`  ${r.nm.padEnd(23)} n=${String(r.s.n).padStart(4)} WR:${r.s.wr.toFixed(1)}% PF:${r.s.pf.toFixed(2)} avg:${(r.s.avg >= 0 ? '+' : '') + r.s.avg.toFixed(2)}% | ${g2}/2 [H2_25:${r.h2.n ? (r.h2.avg >= 0 ? '+' : '') + r.h2.avg.toFixed(2) : '-'}%(${r.h2.n}) H1_26:${r.h1.n ? (r.h1.avg >= 0 ? '+' : '') + r.h1.avg.toFixed(2) : '-'}%(${r.h1.n})]`);
}

// === PART 2: TRUE 1m INTRABAR WICK PARITY CHECK ON L7, L3 & BEST NEW SIGNALS! ===
const moKey = (ts) => new Date(ts).toISOString().slice(0, 7);
const chunkCache = new Map();
async function get1m(sym, ts) {
  const mk = moKey(ts), key = `${sym}|${mk}`;
  if (chunkCache.has(key)) return chunkCache.get(key);
  const root = mk < '2026-01' ? H2 : H1;
  const fp = path.join(root, 'chunks_1m', mk, `${sym}.json.gz`);
  try { const buf = await fs.readFile(fp); const arr = JSON.parse(zlib.gunzipSync(buf).toString('utf8')); if (chunkCache.size > 40) chunkCache.delete(chunkCache.keys().next().value); chunkCache.set(key, arr); return arr; } catch { chunkCache.set(key, null); return null; }
}
console.log('\n=== PART 2: TRUE 1m INTRABAR WICK PARITY CHECK (SL CHECKED BEFORE TP ON EVERY 1-MIN BAR!) ===');
const auditNames = ['L7_BTC_CALM_24', 'L7_ALL_24', 'L3_BASE_48', 'L3_OI24_UP5', 'L3_OI24_UP15', 'L3_RET_SHORT45', 'NEW_SQZ_IGNITE_L_48', 'NEW_RET75_TOP_S_24', 'NEW_RET75_OI_S_48', 'NEW_WHALE_TRAP_S_24', 'NEW_HOLLOW_PUMP_S_24'].filter((n) => B.has(n));
for (const nm of auditNames) {
  const arr = B.get(nm).slice(0, 200); // cap 200/sig for speed, chronological!
  let n1m = 0, sum1h = 0, sum1m = 0, slFlip = 0, tpFlip = 0, exact = 0;
  for (const t of arr) {
    const startTs = t.ts + HOUR, endTs = startTs + t.mh * HOUR;
    const m1 = await get1m(t.sym, startTs);
    if (!m1) continue;
    const m2 = moKey(endTs) !== moKey(startTs) ? await get1m(t.sym, endTs) : null;
    const bars = m2 ? [...m1, ...m2] : m1;
    // Binary search startTs
    let lo = 0, hi = bars.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (+bars[mid][0] < startTs) lo = mid + 1; else hi = mid; }
    if (!bars[lo] || Math.abs(+bars[lo][0] - startTs) > 120000) continue;
    const isS = t.side === -1, ePx = +bars[lo][1];
    const sl = isS ? ePx * (1 + t.sl) : ePx * (1 - t.sl), tp = t.tp > 0 ? (isS ? ePx * (1 - t.tp) : ePx * (1 + t.tp)) : 0;
    let re1m = 'TIME', r1m = null;
    for (let i = lo; i < bars.length; i++) {
      const b = bars[i], bts = +b[0]; if (bts >= endTs) { r1m = (isS ? (ePx - +b[4]) : (+b[4] - ePx)) / ePx * 100 + t.r.fAcc - 0.12; break; }
      const o = +b[1], hh = +b[2], ll = +b[3];
      if (isS ? hh >= sl : ll <= sl) { const xp = isS ? Math.max(sl, o) : Math.min(sl, o); r1m = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100 + t.r.fAcc - 0.12; re1m = 'SL'; break; }
      if (tp > 0 && (isS ? ll <= tp : hh >= tp)) { r1m = t.tp * 100 + t.r.fAcc - 0.12; re1m = 'TP'; break; }
    }
    if (r1m === null) continue;
    n1m++; sum1h += t.r.r; sum1m += r1m;
    if (re1m === t.r.re) exact++; else if (re1m === 'SL' && t.r.re === 'TP') slFlip++; else if (re1m === 'TP' && t.r.re === 'SL') tpFlip++;
  }
  if (!n1m) { console.log(`  ${nm.padEnd(23)}: no 1m match`); continue; }
  const a1h = sum1h / n1m, a1m = sum1m / n1m, gapBps = (a1m - a1h) * 100;
  console.log(`  ${nm.padEnd(23)} n1m=${String(n1m).padStart(3)} | 1h:${(a1h >= 0 ? '+' : '') + a1h.toFixed(2)}% -> 1m:${(a1m >= 0 ? '+' : '') + a1m.toFixed(2)}% (gap:${gapBps >= 0 ? '+' : ''}${gapBps.toFixed(0)}bp) | exact:${exact}/${n1m} TP->SL:${slFlip} SL->TP:${tpFlip}`);
}
console.log(`\nTotal runtime: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
