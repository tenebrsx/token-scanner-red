/**
 * PHASE 205 — BEAST INDICATORS ON #27 M10_APEX_STBL_QV65 ($3.82M 6Y FLAGSHIP!) + #38/#39 BLEND
 *
 * Uses exact phase152 simulation math (5.9Y, 2021-01 -> 2026-11, 684+ coins, 0.07% fee, N7/W3, AC $1M, EX-10).
 * Tests adding Beast indicators on TOP of existing M10_STBL_QV65:
 *   1) Baseline #27 M10_APEX_STBL_QV65 (stablesScaleNeg = 0.75)
 *   2) DVOL 5d Δ > +3 scale (0.75x / 0.50x)
 *   3) 10Y Yield 20d Δ > +0.10 scale (0.75x / 0.50x)
 *   4) BTC < SMA50d scale (0.75x / 0.50x) & ALT_BEAR >= 60% scale (0.75x)
 *   5) Non-competing 80/20 & 85/15 blends of #27 M10 + #38 FHI96_BEAR_WEATHER / #39 FHI96_MACRO_LIQ!
 *
 * ZERO edits to any live or locked file.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const FDATA = path.join(CACHE, 'frontier_data');
const DAY = 86_400_000, HOUR = 3_600_000, H8 = 8 * HOUR, WEEK = 7 * DAY;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const zClip = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
const corr = (a, b) => { const n = Math.min(a.length, b.length); if (n < 5) return 0; const ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n)); let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; } return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0; };
let seed = 205205; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function bootPair(ra, rb, B = 2000) {
  let wSr = 0; const N = Math.min(ra.length, rb.length), Blk = 14;
  for (let p = 0; p < B; p++) {
    let sa = 0, s2a = 0, sb = 0, s2b = 0;
    for (let kk = 0; kk < Math.ceil(N / Blk); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < Blk && kk * Blk + j < N; j++) { const a = ra[(i0 + j) % N], b = rb[(i0 + j) % N]; sa += a; s2a += a * a; sb += b; s2b += b * b; } }
    if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wSr++;
  }
  return wSr / B * 100;
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function readText(fp) { try { return await fs.readFile(fp, 'utf8'); } catch { return ''; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function metrics(rs, ds) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, sr = std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0;
  const h1 = [], h2 = []; for (let i = 0; i < ds.length; i++) (ds[i] < '2024-01-01' ? h1 : h2).push(rs[i]);
  return { e, cagr, dd, sr, cal: dd > 0 ? cagr / dd : 0, wD: Math.min(...rs) * 100, h1: std(h1) > 0 ? mean(h1) / std(h1) * Math.sqrt(365) : 0, h2: std(h2) > 0 ? mean(h2) / std(h2) * Math.sqrt(365) : 0 };
}
function pr(lbl, rs, ds, extra = '') {
  const m = metrics(rs, ds);
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < ds.length; i++) if (ds[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(34)} | $${m.e.toFixed(0).padStart(8)} | ${m.cagr.toFixed(0).padStart(3)}% | DD${m.dd.toFixed(1).padStart(4)}% | SR${m.sr.toFixed(2)} | Cal${m.cal.toFixed(2)} | H1:${m.h1.toFixed(2)} H2:${m.h2.toFixed(2)} | ${yr}${extra ? ' ' + extra : ''}`);
  return m;
}
function makeDayLookup(pairs) { pairs.sort((a, b) => a[0].localeCompare(b[0])); const memo = new Map(); return (ts, back = 0) => { const dk = new Date(ts - (1 + back) * DAY).toISOString().slice(0, 10); if (memo.has(dk)) return memo.get(dk); let lo = 0, hi = pairs.length - 1, ans = NaN; while (lo <= hi) { const m = (lo + hi) >> 1; if (pairs[m][0] <= dk) { ans = pairs[m][1]; lo = m + 1; } else hi = m - 1; } memo.set(dk, ans); return ans; }; }
const parseFred = (txt) => txt.split('\n').slice(1).map((l) => { const [d, v] = l.trim().split(','); return [d, +v]; }).filter(([d, v]) => d && Number.isFinite(v) && v > 0);
const parseJD = (arr, idx) => (arr || []).map((r) => [new Date(+r[0]).toISOString().slice(0, 10), +r[idx]]).filter(([, v]) => Number.isFinite(v) && v > 0);
const dvolAt = makeDayLookup(parseJD(await readJson(path.join(FDATA, 'dvol_BTC.json')), 4));
const y10At = makeDayLookup(parseFred(await readText(path.join(FDATA, 'fred_DGS10.csv'))));
const stblRaw = await readJson(path.join(FDATA, 'defillama_stables.json'));
const stblMap = new Map(); if (Array.isArray(stblRaw)) for (const [ts, v] of stblRaw) stblMap.set(Math.floor(+ts / DAY) * DAY, +v);
const stblChg30 = (dm0) => { const v1 = stblMap.get(dm0 - DAY), v0 = stblMap.get(dm0 - 31 * DAY); return v1 > 0 && v0 > 0 ? (v1 - v0) / v0 : null; };

const tStart = Date.now();
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayMap = new Map(), fund1h = new Map(), fund8h = new Map(), fundDay = new Map();
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f)); if (!Array.isArray(arr) || arr.length < 40) continue;
  const dm = new Map(); for (const r of arr) dm.set(Math.floor(+r[0] / DAY) * DAY, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 });
  dayMap.set(sym, dm);
  const rf = await readJson(path.join(FUND, f)), f1 = new Map(), f8 = new Map(), fd = new Map(), seen = new Set();
  if (Array.isArray(rf)) for (const e of rf) { const ts = +e[0], r = +e[1]; if (!(ts > 0) || !Number.isFinite(r) || seen.has(ts)) continue; seen.add(ts); f1.set(Math.floor(ts / HOUR) * HOUR, (f1.get(Math.floor(ts / HOUR) * HOUR) || 0) + r); f8.set(Math.floor(ts / H8) * H8, (f8.get(Math.floor(ts / H8) * H8) || 0) + r); fd.set(Math.floor(ts / DAY) * DAY, (fd.get(Math.floor(ts / DAY) * DAY) || 0) + r); }
  fund1h.set(sym, f1); fund8h.set(sym, f8); fundDay.set(sym, fd);
}
// Load BTC separately for 50d SMA & BTC24>0!
const btcArr = await readJson(path.join(P1D, 'BTCUSDT.json'));
const btcDayC = new Map(); if (Array.isArray(btcArr)) for (const r of btcArr) btcDayC.set(Math.floor(+r[0] / DAY) * DAY, +r[4]);
const btcBelow50d = (dm0) => { let s = 0, c = 0; for (let i = 1; i <= 50; i++) { const v = btcDayC.get(dm0 - i * DAY); if (v > 0) { s += v; c++; } } const p1 = btcDayC.get(dm0 - DAY); return c >= 40 && p1 > 0 ? p1 < s / c : false; };
const uFDir = path.join(CACHE, 'unseen_2025_2026_listings/funding');
for (const f of (await fs.readdir(uFDir)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
  const sym = f.replace('.json', ''); if (fund1h.get(sym)?.size > 0) continue;
  const rf = await readJson(path.join(uFDir, f)); if (!Array.isArray(rf)) continue;
  const f1 = new Map(), f8 = new Map(), fd = new Map(), seen = new Set();
  for (const e of rf) { const ts = Array.isArray(e) ? +e[0] : +e.time, r = Array.isArray(e) ? +e[1] : +e.rate; if (!(ts > 0) || !Number.isFinite(r) || seen.has(ts)) continue; seen.add(ts); f1.set(Math.floor(ts / HOUR) * HOUR, (f1.get(Math.floor(ts / HOUR) * HOUR) || 0) + r); f8.set(Math.floor(ts / H8) * H8, (f8.get(Math.floor(ts / H8) * H8) || 0) + r); fd.set(Math.floor(ts / DAY) * DAY, (fd.get(Math.floor(ts / DAY) * DAY) || 0) + r); }
  fund1h.set(sym, f1); fund8h.set(sym, f8); fundDay.set(sym, fd);
}

const BASE_MS = Date.UTC(2021, 0, 1), END_MS = Date.UTC(2026, 10, 30, 23), N_H = Math.floor((END_MS - BASE_MS) / HOUR) + 1;
const symOhlc = new Map();
const ensureArr = (sym) => { let a = symOhlc.get(sym); if (!a) { a = new Float32Array(N_H * 4); symOhlc.set(sym, a); } return a; };
function putBar(a, ts, o, h, l, c) { if (!(ts >= BASE_MS && ts <= END_MS && o > 0 && h > 0 && l > 0 && c > 0)) return; const hi = Math.floor((ts - BASE_MS) / HOUR) * 4; if (a[hi] === 0) { a[hi] = o; a[hi + 1] = h; a[hi + 2] = l; a[hi + 3] = c; } else { if (h > a[hi + 1]) a[hi + 1] = h; if (l < a[hi + 2]) a[hi + 2] = l; a[hi + 3] = c; } }
const d21 = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
for (const f of (await fs.readdir(d21)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')) && !isExcludedResMomSymbol(x.replace('.json', '')))) { const a = ensureArr(f.replace('.json', '')), kl = await readJson(path.join(d21, f)); if (Array.isArray(kl)) for (const r of kl) putBar(a, +r[0], +r[1], +r[2], +r[3], +r[4]); }
const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
const zList = []; for (const { dir, months } of ZIPS) for (const f of await fs.readdir(dir)) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (m && months.includes(m[2]) && dayMap.has(m[1]) && !isExcludedResMomSymbol(m[1])) zList.push({ sym: m[1], fp: path.join(dir, f) }); }
for (let i = 0; i < zList.length; i += 24) await Promise.all(zList.slice(i, i + 24).map(async ({ sym, fp }) => { const csv = await unzipCsv(fp); if (!csv) return; const a = ensureArr(sym); for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','); putBar(a, +p[0], +p[1], +p[2], +p[3], +p[4]); } }));
for (const sub of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m', 'unseen_2025_2026_listings/klines1h']) { const dr = path.join(CACHE, sub); for (const f of (await fs.readdir(dr)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')) && !isExcludedResMomSymbol(x.replace('.json', '')))) { const a = ensureArr(f.replace('.json', '')), kl = await readJson(path.join(dr, f)); if (Array.isArray(kl)) for (const r of kl) putBar(a, +r[0], +r[1], +r[2], +r[3], +r[4]); } }
// Also load BTC 1h separately for exact FHI96 BTC24>0!
const btc1h = new Float32Array(N_H);
for (const r of (await readJson(path.join(d21, 'BTCUSDT.json'))) || []) { const hi = Math.floor((+r[0] - BASE_MS) / HOUR); if (hi >= 0 && hi < N_H) btc1h[hi] = +r[4]; }
for (const sub of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m']) for (const r of (await readJson(path.join(CACHE, sub, 'BTCUSDT.json'))) || []) { const hi = Math.floor((+r[0] - BASE_MS) / HOUR); if (hi >= 0 && hi < N_H) btc1h[hi] = +r[4]; }

const syms = [...symOhlc.keys()], dfCache = new Map();
function getDF(sym, dm0) {
  const k = `${sym}|${dm0}`; if (dfCache.has(k)) return dfCache.get(k);
  const dm = dayMap.get(sym), fd = fundDay.get(sym), yb = dm?.get(dm0 - DAY); if (!yb || yb.qv < 3e6) { dfCache.set(k, null); return null; }
  let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = [];
  for (let i = 22; i >= 1; i--) { const b = dm.get(dm0 - i * DAY); if (!b) continue; cs.push(b.c); const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0; if (i <= 3) { c3 += cv; n3++; } if (i <= 7) { qv7 += b.qv; qn++; } if (i <= 14) { c14 += cv; n14++; } }
  const f1d = fd?.get(dm0 - DAY); if (cs.length < 15 || f1d === undefined) { dfCache.set(k, null); return null; }
  const qAvg = qv7 / Math.max(1, qn); if (qAvg < 65e6) { dfCache.set(k, null); return null; }
  const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
  const r7 = cs.length >= 8 ? (cs[n - 1] - cs[n - 8]) / Math.max(1e-12, cs[n - 8]) : 0;
  const o = { qv7: qAvg, rv20: Math.max(0.03, std(rets)), r7, f1d, c3: c3 / Math.max(1, n3), c14: c14 / Math.max(1, n14) }; dfCache.set(k, o); return o;
}
const altBearDay = (dm0) => { let t = 0, d = 0; for (const sym of syms) { const dm = dayMap.get(sym); const b0 = dm?.get(dm0 - DAY), b30 = dm?.get(dm0 - 31 * DAY); if (b0 && b30 && b0.c > 0 && b30.c > 0) { t++; if (b0.c < b30.c) d++; } } return t >= 20 ? (d / t) * 100 : NaN; };
const abDayCache = new Map();
const abAtDay = (dm0) => { if (!abDayCache.has(dm0)) abDayCache.set(dm0, altBearDay(dm0)); return abDayCache.get(dm0); };

const tTimes = []; for (let t = BASE_MS; t <= END_MS - 7 * HOUR; t += H8) tTimes.push(t);
const snaps = tTimes.map((t0) => { const dm0 = Math.floor(t0 / DAY) * DAY, hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4, list = []; for (const sym of syms) { const df = getDF(sym, dm0); if (!df) continue; if (!(symOhlc.get(sym)[hi0] > 0)) continue; const f8p1 = fund8h.get(sym)?.get(t0 - H8) ?? df.f1d / 3; const f24Roll = f8p1 + (fund8h.get(sym)?.get(t0 - 2 * H8) ?? df.f1d / 3) + (fund8h.get(sym)?.get(t0 - 3 * H8) ?? df.f1d / 3); list.push({ sym, ...df, f8p1, f24Roll }); } return list; });
console.log(`Loaded ${syms.length} coins & ${tTimes.length} 8h epochs in ${((Date.now() - tStart) / 1000).toFixed(1)}s`);

function simM10({ dvolScale = 1.0, y10Scale = 1.0, btcBearScale = 1.0, altBearScale = 1.0, fee = 0.0007, dropSyms = null, startEq = 10000, acCoef = 0 } = {}) {
  const nSlots = 6, slots = Array.from({ length: nSlots }, () => []);
  const cdUntil = new Map(), dailyRet = new Map(), symPnl = new Map();
  let eq = startEq, prevDayEq = startEq;
  for (let ti = 0; ti < tTimes.length; ti++) {
    const t0 = tTimes[ti], dm0 = Math.floor(t0 / DAY) * DAY, slot = ti % nSlots;
    let cand = snaps[ti].filter((x) => !dropSyms || !dropSyms.has(x.sym));
    cand.sort((a, b) => b.qv7 - a.qv7); cand = cand.slice(0, 75);
    let fSpread = 0;
    if (cand.length >= 10) {
      const zf8 = zClip(cand.map((x) => x.f8p1)), zf24 = zClip(cand.map((x) => x.f24Roll)), zc3 = zClip(cand.map((x) => x.c3)), zc14 = zClip(cand.map((x) => x.c14));
      for (let i = 0; i < cand.length; i++) cand[i].sc = -((0.5 * zf8[i] + 0.5 * zf24[i]) - 0.60 * zc14[i] - 0.40 * zc3[i]);
      const fv = cand.map((x) => x.f24Roll).sort((a, b) => a - b);
      fSpread = mean(fv.slice(-Math.ceil(fv.length * 0.15))) - mean(fv.slice(0, Math.ceil(fv.length * 0.15)));
    }
    let scMult = clamp(fSpread / 0.0012, 0.5, 1.0);
    const sc30 = stblChg30(dm0); if (sc30 !== null && sc30 < 0) scMult *= 0.75;
    if (dvolScale < 1) { const dv0 = dvolAt(t0), dv5 = dvolAt(t0, 5); if (Number.isFinite(dv0) && Number.isFinite(dv5) && (dv0 - dv5) > 3) scMult *= dvolScale; }
    if (y10Scale < 1) { const y0 = y10At(t0), y20 = y10At(t0, 20); if (Number.isFinite(y0) && Number.isFinite(y20) && (y0 - y20) > 0.10) scMult *= y10Scale; }
    if (btcBearScale < 1 && btcBelow50d(dm0)) scMult *= btcBearScale;
    if (altBearScale < 1 && abAtDay(dm0) >= 60) scMult *= altBearScale;

    const byS = new Map(cand.map((x) => [x.sym, x])), prevLive = new Map();
    for (const p of slots[slot]) if (!p.closed && p.w > 1e-8) prevLive.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, p);
    const nxt = [];
    if (cand.length >= 10) {
      const ranked = [...cand].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * 0.10)), kb = Math.max(k, Math.floor(ranked.length * 0.20));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const ok = (sym, side) => { if ((cdUntil.get(`${side === 1 ? 'L' : 'S'}:${sym}`) || 0) > t0) return false; const x = byS.get(sym); if (!x || x.rv20 > 0.18) return false; if (side === 1 && x.r7 < -0.35) return false; return true; };
      const longs = [], shorts = [];
      for (const ky of prevLive.keys()) { const [sd, sm] = ky.split(':'); const o = byS.get(sm); if (!o || !ok(sm, sd === 'L' ? 1 : -1)) continue; if (sd === 'L' && kL.has(sm)) longs.push(o); if (sd === 'S' && kS.has(sm)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym) && ok(x.sym, 1)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym) && ok(x.sym, -1)) shorts.push(x); }
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0), hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4;
      const addP = (x, side, sumW) => {
        const ky = `${side === 1 ? 'L' : 'S'}:${x.sym}`, w = scMult * (0.5 / nSlots) * (wt(x) / sumW), ePx = symOhlc.get(x.sym)[hi0] || 1, pv = prevLive.get(ky), dw = Math.abs(w - (pv ? pv.w : 0));
        eq -= dw * eq * fee; if (acCoef > 0 && dw > 0) eq -= dw * eq * acCoef * x.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, x.qv7));
        const rgs = side === -1 ? [[0.10, 0.5], [0.15, 0.5]].map(([pct, frac]) => ({ tpPx: ePx * (1 - pct), w: w * frac, hit: false, pend: false })) : [];
        nxt.push({ sym: x.sym, side, w, ePx, curPx: ePx, slPx: side === -1 ? ePx * 1.40 : 0, rgs, closed: false, pendKill: false, qv7: x.qv7, rv20: x.rv20 }); prevLive.delete(ky);
      };
      if (lS > 0) for (const x of longs) addP(x, 1, lS);
      if (sS > 0) for (const x of shorts) addP(x, -1, sS);
    }
    for (const pv of prevLive.values()) { eq -= pv.w * eq * fee; if (acCoef > 0) eq -= pv.w * eq * acCoef * pv.rv20 * Math.sqrt((pv.w * eq) / Math.max(1e6, pv.qv7)); }
    slots[slot] = nxt;
    for (let h = 0; h < 8; h++) {
      const ts = t0 + h * HOUR, hi = Math.floor((ts - BASE_MS) / HOUR) * 4, dk = new Date(ts).toISOString().slice(0, 10), sEq = eq; let hPnl = 0;
      for (let s = 0; s < nSlots; s++) for (const p of slots[s]) {
        if (p.closed || p.w <= 1e-8) continue;
        const a = symOhlc.get(p.sym), o = a[hi], hiP = a[hi + 1], cl = a[hi + 3]; if (!(o > 0)) continue;
        const fPay = fund1h.get(p.sym)?.get(ts) || 0, fC = -p.side * p.w * fPay;
        if (p.pendKill) { const c = p.w * p.side * ((o - p.curPx) / p.curPx) - p.w * fee + fC; hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.closed = true; p.w = 0; cdUntil.set(`L:${p.sym}`, ts + 48 * HOUR); continue; }
        let c = 0;
        if (p.side === -1) { for (const rg of p.rgs) if (!rg.hit && rg.pend && p.w > 1e-8) { const rw = Math.min(rg.w, p.w); c += rw * (-1) * ((o - p.curPx) / p.curPx) - rw * fee + rw * fPay; p.w -= rw; rg.hit = true; } if (p.w <= 1e-8) { hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.closed = true; continue; } }
        if (p.side === -1 && p.slPx > 0 && hiP >= p.slPx) { const xp = Math.max(p.slPx, o) * 1.0015; c += p.w * (-1) * ((xp - p.curPx) / p.curPx) - p.w * fee + p.w * fPay; hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.closed = true; p.w = 0; cdUntil.set(`S:${p.sym}`, ts + 48 * HOUR); continue; }
        if (p.side === -1) { for (const rg of p.rgs) if (!rg.hit && p.w > 1e-8 && cl <= rg.tpPx) rg.pend = true; }
        if (p.side === 1 && (cl - p.ePx) / p.ePx <= -0.25 && (fund8h.get(p.sym)?.get(ts - H8) || 0) < -0.005) p.pendKill = true;
        c += p.w * p.side * ((cl - p.curPx) / p.curPx) + fC; hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.curPx = cl;
      }
      eq = Math.max(10, sEq * Math.max(0.01, 1 + hPnl));
      if (new Date(ts + HOUR).getUTCHours() === 0) { dailyRet.set(dk, (eq - prevDayEq) / prevDayEq); prevDayEq = eq; }
    }
  }
  const ds = [...dailyRet.keys()].sort(), rs = ds.map((d) => dailyRet.get(d));
  return { rs, ds, symPnl };
}

console.log('\n=== PART 1: #27 M10_APEX_STBL_QV65 + BEAST MACRO INDICATORS (5.9Y, N7, 0.07% FEE) ===');
const base = simM10();
const top10 = new Set([...base.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pr('#27 M10_STBL_QV65 (baseline)', base.rs, base.ds, `| EX10:$${(metrics(simM10({ dropSyms: top10 }).rs, base.ds).e / 1e3).toFixed(0)}k AC1M:$${(metrics(simM10({ startEq: 1e6, acCoef: 0.7 }).rs, base.ds).e / 1e3).toFixed(0)}k`);
const testVar = (nm, opts) => {
  const r = simM10(opts), rE = simM10({ ...opts, dropSyms: top10 }), pB = bootPair(r.rs, base.rs);
  pr(nm, r.rs, r.ds, `| EX10:$${(metrics(rE.rs, rE.ds).e / 1e3).toFixed(0)}k P>base=${pB.toFixed(1)}%`);
  return r;
};
testVar('#27 + DVOL5d>+3 -> 0.75x', { dvolScale: 0.75 });
testVar('#27 + DVOL5d>+3 -> 0.50x', { dvolScale: 0.50 });
testVar('#27 + 10Y20d>+0.10 -> 0.75x', { y10Scale: 0.75 });
testVar('#27 + 10Y20d>+0.10 -> 0.50x', { y10Scale: 0.50 });
testVar('#27 + BTC<50d -> 0.75x', { btcBearScale: 0.75 });
testVar('#27 + ALT_BEAR>=60% -> 0.75x', { altBearScale: 0.75 });
testVar('#27 + DVOL0.75 + 10Y0.75', { dvolScale: 0.75, y10Scale: 0.75 });

// Build exact #38 & #39 daily return series on exact same calendar `base.ds`!
console.log('\n=== PART 2: NON-COMPETING BLEND #27 M10_STBL_QV65 + #38 / #39 FHI96 (5.9Y) ===');
const fhi38 = [], fhi39 = [];
for (const sym of syms) {
  const a = symOhlc.get(sym), dm = dayMap.get(sym), f1 = fund1h.get(sym); if (!a || !dm) continue;
  let last = 0;
  for (let hi = 96; hi < N_H - 76; hi++) {
    const ts = BASE_MS + hi * HOUR, o = a[hi * 4], h = a[hi * 4 + 1], c = a[hi * 4 + 3];
    if (!(o > 0 && c > 0) || ts - last < DAY) continue;
    const dm0 = Math.floor(ts / DAY) * DAY, sc30 = stblChg30(dm0);
    if (sc30 !== null && sc30 * 100 > 2) continue;
    const dv0 = dvolAt(ts), dv5 = dvolAt(ts, 5);
    if (Number.isFinite(dv0) && Number.isFinite(dv5) && (dv0 - dv5) > 3) continue;
    const b0 = btc1h[hi], b24 = hi >= 24 ? btc1h[hi - 24] : 0;
    const btc24 = b0 > 0 && b24 > 0 ? (b0 - b24) / b24 * 100 : (btcDayC.get(dm0 - DAY) > 0 && btcDayC.get(dm0 - 2 * DAY) > 0 ? (btcDayC.get(dm0 - DAY) - btcDayC.get(dm0 - 2 * DAY)) / btcDayC.get(dm0 - 2 * DAY) * 100 : 0);
    if (!(btc24 > 0)) continue;
    const c7 = dm.get(dm0 - 8 * DAY)?.c, c14 = dm.get(dm0 - 15 * DAY)?.c, qv = dm.get(dm0 - DAY)?.qv || 0;
    if (!(c7 > 0 && c <= c7 && c14 > 0 && c <= c14 && qv >= 10e6)) continue;
    let hi96 = 0; for (let j = hi - 96; j < hi; j++) if (a[j * 4 + 1] > hi96) hi96 = a[j * 4 + 1];
    if (!(h > hi96 && c < hi96 && c < o)) continue;
    const ePx = a[(hi + 1) * 4]; if (!(ePx > 0)) continue;
    let r = null, exTs = 0; const sl = ePx * 1.25, tp = ePx * 0.80; let cf = 0;
    for (let f = 0; f < 72; f++) {
      const idx = hi + 1 + f, bts = BASE_MS + idx * HOUR, bo = a[idx * 4], bh = a[idx * 4 + 1], bl = a[idx * 4 + 2], bc = a[idx * 4 + 3];
      if (!(bo > 0)) continue; cf += f1?.get(bts) || 0;
      if (bh >= sl) { r = Math.max(-100, (ePx - Math.max(sl, bo) * 1.02) / ePx * 100 + cf * 100 - 0.40); exTs = bts + HOUR; break; }
      if (bl <= tp) { r = 20 + cf * 100 - 0.40; exTs = bts + HOUR; break; }
      if (f === 71) { r = Math.max(-100, (ePx - bc) / ePx * 100 + cf * 100 - 0.40); exTs = bts + HOUR; }
    }
    if (r === null) continue;
    last = ts; const ev = { sym, entryTs: BASE_MS + (hi + 1) * HOUR, exitTs: exTs, r, qv };
    fhi39.push(ev);
    if (btcBelow50d(dm0) && abAtDay(dm0) >= 60) fhi38.push(ev);
  }
}
function dailyFromEvs(evs) {
  const byTs = new Map(); for (const e of [...evs].sort((a, b) => a.entryTs - b.entryTs || b.qv - a.qv || a.sym.localeCompare(b.sym))) (byTs.get(e.entryTs) || byTs.set(e.entryTs, []).get(e.entryTs)).push(e);
  const open = new Map(), dEq = new Map(); let eq = 10000;
  for (let ts = BASE_MS; ts <= END_MS; ts += HOUR) {
    for (const [sy, o] of [...open]) if (o.exitTs <= ts) { eq += o.not * (o.r / 100); open.delete(sy); }
    for (const t of (byTs.get(ts) || [])) { if (open.has(t.sym) || open.size >= 20) continue; open.set(t.sym, { ...t, not: eq * 0.05 }); }
    if (new Date(ts + HOUR).getUTCHours() === 0) dEq.set(new Date(ts).toISOString().slice(0, 10), eq);
  }
  let pe = 10000; return base.ds.map((d) => { const ce = dEq.get(d) || pe, dr = (ce - pe) / pe; pe = ce; return dr; });
}
const rs38 = dailyFromEvs(fhi38), rs39 = dailyFromEvs(fhi39);
console.log(`  #38 events=${fhi38.length}, #39 events=${fhi39.length}, ρ(#27,#38)=${corr(base.rs, rs38).toFixed(3)}, ρ(#27,#39)=${corr(base.rs, rs39).toFixed(3)}`);
for (const [nm, sl] of [['#38 Bear', rs38], ['#39 Macro', rs39]]) {
  for (const w of [0.10, 0.20, 0.30]) {
    const bl = base.rs.map((x, i) => (1 - w) * x + w * sl[i]);
    pr(`${Math.round((1 - w) * 100)}/${Math.round(w * 100)} #27 + ${nm}`, bl, base.ds, `| P>base=${bootPair(bl, base.rs).toFixed(1)}%`);
  }
}
console.log(`\nDone in ${((Date.now() - tStart) / 1000).toFixed(1)}s`);
