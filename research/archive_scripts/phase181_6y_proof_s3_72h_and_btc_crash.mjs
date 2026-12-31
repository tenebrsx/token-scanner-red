/**
 * PHASE 181 — 6Y ZERO-SURVIVORSHIP PROOF (2021–2026, 472c) FOR S3_fl25:
 *             48h vs 72h HOLD & NO-BTC vs btc24 <= -2% (BEFORE upgrading live #30–#32!)
 *
 * Also checks 18M V2f with UNI SL20 (keeping original UNI untouched) vs SL16!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000;
const FDIR = path.join(CACHE, 'mega_7y/funding');
const A1H = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
const VAULTS = [['token_scanner_2025_h2'], ['token_scanner_2026_h1'], ['token_scanner_90d_oos'], ['token_scanner_90d']];
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function parseFund(arr) {
  const seen = new Set(), out = []; if (!Array.isArray(arr)) return out;
  for (const e of arr) { const t = +e[0], r = +e[1]; if (!(t > 0) || !Number.isFinite(r) || seen.has(t)) continue; seen.add(t); out.push({ t, r }); }
  return out.sort((a, b) => a.t - b.t);
}
const s6Start = Date.UTC(2021, 0, 1), s6End = Date.UTC(2026, 11, 25);
const TOTAL_H = Math.ceil((s6End - s6Start) / HOUR) + 120;
const hIdx = (ts) => Math.floor((ts - s6Start) / HOUR);
const totArr = new Int16Array(TOTAL_H), flArr = new Int16Array(TOTAL_H);

const uSet = new Set(['BTCUSDT']);
for (const f of await fs.readdir(A1H)) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
for (const [v] of VAULTS) for (const f of await fs.readdir(path.join(CACHE, v, 'klines15m'))) if (f.endsWith('.json')) { const s = f.replace('.json', ''); if (!isExcludedResMomSymbol(s)) uSet.add(s); }
const uList = [...uSet].sort();

async function loadCoin6y(sym) {
  const mp = new Map();
  const arch = await readJson(path.join(A1H, `${sym}.json`));
  if (Array.isArray(arch)) for (const r of arch) { const ts = +r[0], c = +r[4]; if (ts >= s6Start - 48 * HOUR && ts <= s6End + 96 * HOUR && c > 0) mp.set(ts, [ts, +r[1], +r[2], +r[3], c]); }
  for (const [v] of VAULTS) {
    const k = await readJson(path.join(CACHE, v, 'klines15m', `${sym}.json`));
    if (Array.isArray(k)) for (const r of k) {
      const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4];
      if (ts < s6Start - 48 * HOUR || ts > s6End + 96 * HOUR || !(c > 0)) continue;
      const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk);
      if (!ex) mp.set(hk, [hk, o, h, lo, c]);
      else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; }
    }
  }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
}

function runEx(kl, fl, eIdx, eTs, ePx, maxH, slF, tpF) {
  const sl = ePx * (1 - slF), tp = ePx * (1 + tpF);
  let q = 0; while (q < fl.length && fl[q].t <= eTs) q++; let cf = 0;
  for (let f = 0; f < maxH; f++) {
    const br = kl[eIdx + f]; if (!br) break;
    const bts = br[0], o = br[1], h = br[2], l = br[3], c = br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
    const fAcc = -cf * 100;
    if (l <= sl) return { r: Math.max(-100, (Math.min(sl, o) * 0.98 - ePx) / ePx * 100 + fAcc - 0.40), exitTs: bts + HOUR };
    if (h >= tp) return { r: tpF * 100 + fAcc - 0.40, exitTs: bts + HOUR };
    if (f + 1 === maxH) {
      while (q < fl.length && fl[q].t <= bts + HOUR) { if (fl[q].t > eTs) cf += fl[q].r; q++; }
      return { r: Math.max(-100, (c - ePx) / ePx * 100 - cf * 100 - 0.40), exitTs: bts + HOUR };
    }
  }
  return null;
}

function summarize(nm, evs) {
  const list = [...evs].sort((a, b) => a.ts - b.ts);
  const open = new Map(), act = [], recent = [], daily = new Map(), yrR = new Map(), symP = new Map();
  let eq = 1000, pk = 1000, dd = 0, n = 0, w = 0, gw = 0, gl = 0; const rs = [];
  const fl = (ts) => { for (let i = act.length - 1; i >= 0; i--) if (act[i].ex.exitTs <= ts) { const o = act[i], pnl = o.not * (o.ex.r / 100), prev = eq; eq += pnl; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); const dk = new Date(o.ex.exitTs).toISOString().slice(0, 10); daily.set(dk, (daily.get(dk) || 0) + pnl / Math.max(10, prev)); yrR.set(dk.slice(0, 4), (yrR.get(dk.slice(0, 4)) || 1) * Math.max(0.01, 1 + pnl / Math.max(10, prev))); symP.set(o.sym, (symP.get(o.sym) || 0) + o.ex.r); if (o.ex.r > 0) { w++; gw += o.ex.r; } else gl += Math.abs(o.ex.r); rs.push(o.ex.r); n++; open.delete(o.sym); act.splice(i, 1); } };
  for (const t of list) { fl(t.ts); if (open.has(t.sym) || act.length >= 8) continue; while (recent.length && t.ts - recent[0] > 12 * HOUR) recent.shift(); if (recent.length >= 4) continue; const m = Math.min(eq * 0.08, Math.max(0, eq * 0.64 - act.reduce((s, o) => s + o.m, 0))); if (m < 10) continue; const o = { sym: t.sym, ex: t.ex, m, not: m * 2 }; open.set(t.sym, o); act.push(o); recent.push(t.ts); }
  fl(Infinity);
  const drs = []; for (let d = s6Start; d <= s6End; d += DAY) drs.push(daily.get(new Date(d).toISOString().slice(0, 10)) || 0);
  const sr = std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0;
  const yrs = ['2021', '2022', '2023', '2024', '2025', '2026'].map((y) => `${y.slice(2)}:${(((yrR.get(y) || 1) - 1) * 100).toFixed(0)}%`).join(' ');
  const drop = new Set([...symP.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  // real re-sim EX-10C
  let e2 = 1000; const o2 = new Map(), a2 = [], r2 = [];
  const fl2 = (ts) => { for (let i = a2.length - 1; i >= 0; i--) if (a2[i].ex.exitTs <= ts) { e2 += a2[i].not * (a2[i].ex.r / 100); o2.delete(a2[i].sym); a2.splice(i, 1); } };
  for (const t of list.filter((e) => !drop.has(e.sym))) { fl2(t.ts); if (o2.has(t.sym) || a2.length >= 8) continue; while (r2.length && t.ts - r2[0] > 12 * HOUR) r2.shift(); if (r2.length >= 4) continue; const m = Math.min(e2 * 0.08, Math.max(0, e2 * 0.64 - a2.reduce((s, o) => s + o.m, 0))); if (m < 10) continue; const o = { sym: t.sym, ex: t.ex, m, not: m * 2 }; o2.set(t.sym, o); a2.push(o); r2.push(t.ts); } fl2(Infinity);
  console.log(`  ${nm.padEnd(28)} | n=${String(n).padStart(3)} WR:${(n ? w / n * 100 : 0).toFixed(1)}% PF:${(gl ? gw / gl : 0).toFixed(2)} avg:+${mean(rs).toFixed(2)}% | $${String(Math.round(eq)).padStart(5)} DDx:${dd.toFixed(1)}% SR:${sr.toFixed(2)} EX10C:$${Math.round(e2)} | ${yrs}`);
}

const t0 = Date.now();
const btcKl = await loadCoin6y('BTCUSDT'), btcC = new Float32Array(TOTAL_H);
for (const r of btcKl) { const i = hIdx(r[0]); if (i >= 0 && i < TOTAL_H) btcC[i] = r[4]; }
for (const sym of uList) {
  if (sym === 'BTCUSDT') continue;
  const kl = await loadCoin6y(sym); if (kl.length < 500) continue;
  const p = new Float32Array(TOTAL_H); for (const r of kl) { const j = hIdx(r[0]); if (j >= 0 && j < TOTAL_H) p[j] = r[4]; }
  for (let j = 24; j < TOTAL_H; j++) if (p[j] > 0 && p[j - 24] > 0) { totArr[j]++; if ((p[j] - p[j - 24]) / p[j - 24] <= -0.08) flArr[j]++; }
}
const flAt = (ts) => { const j = hIdx(ts); return j >= 0 && j < TOTAL_H && totArr[j] > 0 ? flArr[j] / totArr[j] * 100 : 0; };

const sets = { f25_48: [], f25_72: [], f25_b2_48: [], f25_b2_72: [], f40_48: [], f40_72: [] };
for (const sym of uList) {
  if (sym === 'BTCUSDT') continue;
  const kl = await loadCoin6y(sym); if (kl.length < 500) continue;
  const fl = parseFund(await readJson(path.join(FDIR, `${sym}.json`)));
  const pxM = new Map(); for (const r of kl) pxM.set(r[0], r[4]);
  let last = 0;
  for (let k = 24; k < kl.length - 80; k++) {
    const ts = kl[k][0], o = kl[k][1], h = kl[k][2], l = kl[k][3], c = kl[k][4];
    if (ts < s6Start || ts > s6End || !(c > 0 && o > 0) || ts - last < 24 * HOUR) continue;
    const p24 = pxM.get(ts - DAY); if (!(p24 > 0)) continue;
    const chg24 = (c - p24) / p24 * 100, lW = (Math.min(o, c) - l) / Math.max(1e-12, h - l), fl_ = flAt(ts);
    if (!(chg24 <= -20 && lW >= 0.35 && c > o && fl_ >= 25)) continue;
    const bi = hIdx(ts), btc24 = bi >= 24 && btcC[bi] > 0 && btcC[bi - 24] > 0 ? (btcC[bi] - btcC[bi - 24]) / btcC[bi - 24] * 100 : 0;
    let atrS = 0; for (let j = k - 13; j <= k; j++) atrS += Math.max(kl[j][2] - kl[j][3], Math.abs(kl[j][2] - kl[j - 1][4]), Math.abs(kl[j][3] - kl[j - 1][4]));
    const atr = Math.max(0.005, (atrS / 14) / c), slF = clamp(atr * 4, 0.10, 0.30), tpF = clamp(atr * 8, 0.20, 0.65);
    const eBar = kl[k + 1]; if (!eBar || !(eBar[1] > 0)) continue;
    const e48 = runEx(kl, fl, k + 1, eBar[0], eBar[1], 48, slF, tpF);
    const e72 = runEx(kl, fl, k + 1, eBar[0], eBar[1], 72, slF, tpF);
    if (e48 && e72) {
      last = ts;
      sets.f25_48.push({ sym, ts, ex: e48 }); sets.f25_72.push({ sym, ts, ex: e72 });
      if (btc24 <= -2) { sets.f25_b2_48.push({ sym, ts, ex: e48 }); sets.f25_b2_72.push({ sym, ts, ex: e72 }); }
      if (fl_ >= 40) { sets.f40_48.push({ sym, ts, ex: e48 }); sets.f40_72.push({ sym, ts, ex: e72 }); }
    }
  }
}
console.log(`=== 6Y ZERO-SURVIVORSHIP PROOF (${uList.length} coins, 2021–2026, ${((Date.now() - t0) / 1000).toFixed(1)}s) ===`);
for (const [k, ev] of Object.entries(sets)) summarize(k, ev);
