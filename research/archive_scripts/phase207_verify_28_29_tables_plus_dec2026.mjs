/**
 * PHASE 207 — RE-VERIFY EXACT #28 / #29 TABLES (phase153 + phase155) + UNSEEN DEC 2026 OOS
 *
 * Directly re-tests EVERY row of the user's two pasted historical tables:
 *   - Table 1 (phase155 monitor ablation): #28 LK_ON+W6, W2 (RED72), W3 (R72+FS), W5 (drop TRAIL),
 *     LK_OFF+W6, #29 LK_ON+W6, W2, W3
 *   - Table 2 (phase153 union table): #28 LIVE, A20+UNION-A (q=.08), UNION-B (cp=1.0),
 *     UNION-C (FNG1.5x), UNION-F (50/50 M10+M5), A10+UNION-A
 *
 * Plus:
 *   - Fixes phase206's minor clamp(mult, 0.15 -> 0.25) discrepancy vs phase153/155!
 *   - Extends data by 26 BRAND-NEW UNSEEN DAYS (2026-12-01 -> 2026-12-26) from
 *     token_scanner_90d/klines15m (179 coins) + mega_7y/1d + mega_7y/funding!
 *   - Runs fast integer day indexing (zero Date()/toISOString() inside inner loops), SOLO.
 *
 * ZERO edits to any live or locked file.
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
const FDATA = path.join(CACHE, 'frontier_data');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const { trades: raw18 } = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase97_1m_monitor_data.json'), 'utf8'));

const DAY = 86_400_000, HOUR = 3_600_000, H8 = 8 * HOUR;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
const zClip = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
let seed = 207207; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function bootPair(ra, rb, B = 5000) {
  let wSr = 0, wEq = 0; const N = Math.min(ra.length, rb.length), Blk = 14, nBlk = Math.ceil(N / Blk);
  for (let p = 0; p < B; p++) {
    let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0;
    for (let kk = 0; kk < nBlk; kk++) {
      const i0 = Math.floor(rnd() * N);
      for (let j = 0; j < Blk && kk * Blk + j < N; j++) {
        const idx = (i0 + j) % N, a = ra[idx], b = rb[idx];
        ea *= 1 + a; eb *= 1 + b; sa += a; s2a += a * a; sb += b; s2b += b * b;
      }
    }
    if (ea > eb) wEq++;
    if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wSr++;
  }
  return { pEq: wEq / B * 100, pSr: wSr / B * 100 };
}
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function predV2(t, s) { const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]]; let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i]; return sig(z); }

const BASE_MS = Date.UTC(2021, 0, 1);
const ORIG_END_MS = Date.UTC(2026, 10, 30, 23); // 2026-11-30 (original phase153/155 cutoff)
const NEW_END_MS = Date.UTC(2026, 11, 25, 23);  // 2026-12-25 (full last UTC day in 90d/mega_7y!)
const N_H = Math.floor((NEW_END_MS - BASE_MS) / HOUR) + 1;
const N_D = Math.ceil(N_H / 24);
const dkList = Array.from({ length: N_D }, (_, d) => new Date(BASE_MS + d * DAY).toISOString().slice(0, 10));
const ORIG_D = dkList.indexOf('2026-11-30') + 1;
const tsToD = (ts) => Math.floor((ts - BASE_MS) / DAY);
const maxRaw18Ts = Math.max(...raw18.map((t) => t.ts));
console.log(`Calendar: ${dkList[0]} -> ${dkList[ORIG_D - 1]} (${ORIG_D}d orig) -> ${dkList[N_D - 1]} (${N_D}d extended, +${N_D - ORIG_D} unseen Dec days) | raw18 max=${new Date(maxRaw18Ts).toISOString().slice(0, 16)}`);

function metrics(rs, ds) {
  let e = 10000, pk = 10000, dd = 0, wD = 0;
  for (let i = 0; i < rs.length; i++) { const r = rs[i]; if (r * 100 < wD) wD = r * 100; e *= Math.max(0.01, 1 + r); if (e > pk) pk = e; const d = (pk - e) / pk * 100; if (d > dd) dd = d; }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, sr = std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0;
  return { e, cagr, dd, sr, cal: dd > 0 ? cagr / dd : 0, wD };
}
function sliceRet(rs, i0, i1) { let x = 1; for (let i = i0; i < i1 && i < rs.length; i++) x *= Math.max(0.01, 1 + rs[i]); return (x - 1) * 100; }
function pr(lbl, rs, ds, extra = '') {
  const m = metrics(rs, ds);
  const y22 = (() => { let x = 1; for (let i = 0; i < ds.length; i++) if (ds[i].startsWith('2022')) x *= Math.max(0.01, 1 + rs[i]); return (x - 1) * 100; })();
  const dec = sliceRet(rs, ORIG_D, rs.length);
  console.log(`  ${lbl.padEnd(32)} | $${m.e.toFixed(0).padStart(9)} | ${m.cagr.toFixed(0).padStart(3)}% | DD${m.dd.toFixed(1).padStart(4)}% | SR${m.sr.toFixed(2)} | Cal${m.cal.toFixed(2).padStart(5)} | wD:${(m.wD.toFixed(1) + '%').padStart(6)} | 22:${y22.toFixed(0).padStart(3)}% | Dec26:${(dec >= 0 ? '+' : '') + dec.toFixed(1)}%${extra ? ' ' + extra : ''}`);
  return m;
}

const tStart = Date.now();
const stblRaw = await readJson(path.join(FDATA, 'defillama_stables.json'));
const stblMap = new Map(); if (Array.isArray(stblRaw)) for (const [ts, v] of stblRaw) stblMap.set(Math.floor(+ts / DAY) * DAY, +v);
const stblChg30 = (dm0) => { const v1 = stblMap.get(dm0 - DAY), v0 = stblMap.get(dm0 - 31 * DAY); return v1 > 0 && v0 > 0 ? (v1 - v0) / v0 : null; };
const fngRaw = await readJson(path.join(FDATA, 'fng.json'));
const fngMap = new Map(); if (Array.isArray(fngRaw)) for (const [ts, v] of fngRaw) fngMap.set(Math.floor(+ts / DAY) * DAY, +v);
const fngPrev = (dm0) => fngMap.get(dm0 - DAY) ?? null;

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
const uFDir = path.join(CACHE, 'unseen_2025_2026_listings/funding');
for (const f of (await fs.readdir(uFDir)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
  const sym = f.replace('.json', ''); if (fund1h.get(sym)?.size > 0) continue;
  const rf = await readJson(path.join(uFDir, f)); if (!Array.isArray(rf)) continue;
  const f1 = new Map(), f8 = new Map(), fd = new Map(), seen = new Set();
  for (const e of rf) { const ts = Array.isArray(e) ? +e[0] : +e.time, r = Array.isArray(e) ? +e[1] : +e.rate; if (!(ts > 0) || !Number.isFinite(r) || seen.has(ts)) continue; seen.add(ts); f1.set(Math.floor(ts / HOUR) * HOUR, (f1.get(Math.floor(ts / HOUR) * HOUR) || 0) + r); f8.set(Math.floor(ts / H8) * H8, (f8.get(Math.floor(ts / H8) * H8) || 0) + r); fd.set(Math.floor(ts / DAY) * DAY, (fd.get(Math.floor(ts / DAY) * DAY) || 0) + r); }
  fund1h.set(sym, f1); fund8h.set(sym, f8); fundDay.set(sym, fd);
}

const symOhlc = new Map();
const ensureArr = (sym) => { let a = symOhlc.get(sym); if (!a) { a = new Float32Array(N_H * 4); symOhlc.set(sym, a); } return a; };
function putBar(a, ts, o, h, l, c) { if (!(ts >= BASE_MS && ts <= NEW_END_MS && o > 0 && h > 0 && l > 0 && c > 0)) return; const hi = Math.floor((ts - BASE_MS) / HOUR) * 4; if (a[hi] === 0) { a[hi] = o; a[hi + 1] = h; a[hi + 2] = l; a[hi + 3] = c; } else { if (h > a[hi + 1]) a[hi + 1] = h; if (l < a[hi + 2]) a[hi + 2] = l; a[hi + 3] = c; } }
const d21 = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
for (const f of (await fs.readdir(d21)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) { const a = ensureArr(f.replace('.json', '')), kl = await readJson(path.join(d21, f)); if (Array.isArray(kl)) for (const r of kl) putBar(a, +r[0], +r[1], +r[2], +r[3], +r[4]); }
const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
const zList = []; for (const { dir, months } of ZIPS) for (const f of await fs.readdir(dir)) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (m && months.includes(m[2]) && dayMap.has(m[1])) zList.push({ sym: m[1], fp: path.join(dir, f) }); }
for (let i = 0; i < zList.length; i += 24) await Promise.all(zList.slice(i, i + 24).map(async ({ sym, fp }) => { const csv = await unzipCsv(fp); if (!csv) return; const a = ensureArr(sym); for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','); putBar(a, +p[0], +p[1], +p[2], +p[3], +p[4]); } }));
// Include token_scanner_90d/klines15m to extend cleanly through 2026-12-25!
for (const sub of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m', 'unseen_2025_2026_listings/klines1h', 'token_scanner_90d/klines15m']) {
  const dr = path.join(CACHE, sub);
  for (const f of (await fs.readdir(dr)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
    const a = ensureArr(f.replace('.json', '')), kl = await readJson(path.join(dr, f));
    if (Array.isArray(kl)) for (const r of kl) putBar(a, +r[0], +r[1], +r[2], +r[3], +r[4]);
  }
}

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

const fStblNeg = new Uint8Array(N_D), fGreed = new Uint8Array(N_D);
for (let d = 0; d < N_D; d++) {
  const dm0 = BASE_MS + d * DAY;
  const sc30 = stblChg30(dm0); if (sc30 !== null && sc30 < 0) fStblNeg[d] = 1;
  const fg = fngPrev(dm0); if (fg !== null && fg > 75) fGreed[d] = 1;
}

const tTimes = []; for (let t = BASE_MS; t <= NEW_END_MS - 7 * HOUR; t += H8) tTimes.push(t);
const snaps = tTimes.map((t0) => {
  const dm0 = Math.floor(t0 / DAY) * DAY, hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4, list = [];
  for (const sym of syms) {
    const df = getDF(sym, dm0); if (!df) continue;
    if (!(symOhlc.get(sym)[hi0] > 0)) continue;
    const f8 = fund8h.get(sym), f8p1 = f8?.get(t0 - H8) ?? df.f1d / 3;
    const f24Roll = f8p1 + (f8?.get(t0 - 2 * H8) ?? df.f1d / 3) + (f8?.get(t0 - 3 * H8) ?? df.f1d / 3);
    list.push({ sym, ...df, f8p1, f24Roll });
  }
  return list;
});
// Sanity check Dec 2026 universe coverage!
const decSnaps = snaps.slice(Math.floor(ORIG_D * 3));
console.log(`[load] ${syms.length} coins, ${tTimes.length} epochs in ${((Date.now() - tStart) / 1000).toFixed(1)}s | Dec26 avg eligible qv>=65M coins: ${mean(decSnaps.map((s) => s.length)).toFixed(1)}`);

function simCore({ q = 0.10, bufQ = 0.20, convPow = 0.5, greedLev = 1.0, lKillDrop = -0.25, tpMode = 'nextOpen', fee = 0.0007, tpFee = 0.0007, slSlip = 0.0015 } = {}) {
  const nSlots = 6, slots = Array.from({ length: nSlots }, () => []);
  const cdUntil = new Map(), drs = []; let eq = 10000, prevDayEq = 10000;
  for (let ti = 0; ti < tTimes.length; ti++) {
    const t0 = tTimes[ti], di = Math.floor((t0 - BASE_MS) / DAY), slot = ti % nSlots;
    const cand = snaps[ti].slice(); cand.sort((a, b) => b.qv7 - a.qv7); if (cand.length > 75) cand.length = 75;
    let fSpread = 0;
    if (cand.length >= 10) {
      const zf8 = zClip(cand.map((x) => x.f8p1)), zf24 = zClip(cand.map((x) => x.f24Roll)), zc3 = zClip(cand.map((x) => x.c3)), zc14 = zClip(cand.map((x) => x.c14));
      for (let i = 0; i < cand.length; i++) cand[i].sc = -(0.5 * zf8[i] + 0.5 * zf24[i] - 0.60 * zc14[i] - 0.40 * zc3[i]);
      const fv = cand.map((x) => x.f24Roll).sort((a, b) => a - b), m15 = Math.ceil(fv.length * 0.15);
      fSpread = mean(fv.slice(-m15)) - mean(fv.slice(0, m15));
    }
    let scMult = clamp(fSpread / 0.0012, 0.5, 1.0);
    if (fStblNeg[di]) scMult *= 0.75;
    if (greedLev > 1 && fGreed[di]) scMult *= greedLev;

    const byS = new Map(cand.map((x) => [x.sym, x])), prevLive = new Map();
    for (const p of slots[slot]) if (!p.closed && p.w > 1e-8) prevLive.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, p);
    const nxt = [];
    if (cand.length >= 10) {
      const ranked = [...cand].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const ok = (sym, side) => { if ((cdUntil.get(`${side === 1 ? 'L' : 'S'}:${sym}`) || 0) > t0) return false; const x = byS.get(sym); if (!x || x.rv20 > 0.18) return false; if (side === 1 && x.r7 < -0.35) return false; return true; };
      const longs = [], shorts = [];
      for (const ky of prevLive.keys()) { const isL = ky[0] === 'L', sm = ky.slice(2), o = byS.get(sm); if (!o || !ok(sm, isL ? 1 : -1)) continue; if (isL && kL.has(sm)) longs.push(o); if (!isL && kS.has(sm)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym) && ok(x.sym, 1)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym) && ok(x.sym, -1)) shorts.push(x); }
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** convPow / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0), hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4;
      const addP = (x, side, sumW) => {
        const ky = `${side === 1 ? 'L' : 'S'}:${x.sym}`, w = scMult * (0.5 / nSlots) * (wt(x) / sumW);
        const ePx = symOhlc.get(x.sym)[hi0] || 1, pv = prevLive.get(ky), dw = Math.abs(w - (pv ? pv.w : 0));
        eq -= dw * eq * fee;
        const rgs = side === -1 ? [[0.10, 0.5], [0.15, 0.5]].map(([pct, frac]) => ({ tpPx: ePx * (1 - pct), w: w * frac, hit: false, pend: false })) : [];
        nxt.push({ sym: x.sym, side, w, ePx, curPx: ePx, slPx: side === -1 ? ePx * 1.40 : 0, rgs, closed: false, pendKill: false, a: symOhlc.get(x.sym), f1: fund1h.get(x.sym), f8: fund8h.get(x.sym) });
        prevLive.delete(ky);
      };
      if (lS > 0) for (const x of longs) addP(x, 1, lS);
      if (sS > 0) for (const x of shorts) addP(x, -1, sS);
    }
    for (const pv of prevLive.values()) eq -= pv.w * eq * fee;
    slots[slot] = nxt;
    const hBase = Math.floor((t0 - BASE_MS) / HOUR);
    for (let h = 0; h < 8; h++) {
      const hIdx = hBase + h, ts = t0 + h * HOUR, hi = hIdx * 4, sEq = eq; let hPnl = 0;
      for (let s = 0; s < nSlots; s++) {
        const arr = slots[s];
        for (let pi = 0; pi < arr.length; pi++) {
          const p = arr[pi]; if (p.closed || p.w <= 1e-8) continue;
          const a = p.a, o = a[hi], hiP = a[hi + 1], loP = a[hi + 2], cl = a[hi + 3]; if (!(o > 0)) continue;
          const fPay = p.f1?.get(ts) || 0, fC = -p.side * p.w * fPay;
          if (p.pendKill) { hPnl += p.w * p.side * ((o - p.curPx) / p.curPx) - p.w * fee + fC; p.closed = true; p.w = 0; cdUntil.set(`L:${p.sym}`, ts + 48 * HOUR); continue; }
          let c = 0;
          if (p.side === -1 && tpMode === 'nextOpen') {
            for (const rg of p.rgs) if (!rg.hit && rg.pend && p.w > 1e-8) { const rw = Math.min(rg.w, p.w); c += rw * (-1) * ((o - p.curPx) / p.curPx) - rw * tpFee + rw * fPay; p.w -= rw; rg.hit = true; }
            if (p.w <= 1e-8) { hPnl += c; p.closed = true; continue; }
          }
          if (p.side === -1 && p.slPx > 0 && hiP >= p.slPx) { const xp = Math.max(p.slPx, o) * (1 + slSlip); hPnl += c + p.w * (-1) * ((xp - p.curPx) / p.curPx) - p.w * fee + p.w * fPay; p.closed = true; p.w = 0; cdUntil.set(`S:${p.sym}`, ts + 48 * HOUR); continue; }
          if (p.side === -1) {
            for (const rg of p.rgs) if (!rg.hit && p.w > 1e-8) {
              if (tpMode === 'wick' && loP <= rg.tpPx) { const rw = Math.min(rg.w, p.w); c += rw * (-1) * ((rg.tpPx - p.curPx) / p.curPx) - rw * tpFee + rw * fPay; p.w -= rw; rg.hit = true; }
              else if (tpMode === 'nextOpen' && cl <= rg.tpPx) rg.pend = true;
            }
            if (p.w <= 1e-8) { hPnl += c; p.closed = true; continue; }
          }
          if (p.side === 1 && lKillDrop < 0 && (cl - p.ePx) / p.ePx <= lKillDrop && (p.f8?.get(ts - H8) || 0) < -0.005) p.pendKill = true;
          hPnl += c + p.w * p.side * ((cl - p.curPx) / p.curPx) + fC; p.curPx = cl;
        }
      }
      eq = Math.max(10, sEq * Math.max(0.01, 1 + hPnl));
      if ((hIdx + 1) % 24 === 0) { drs.push((eq - prevDayEq) / prevDayEq); prevDayEq = eq; }
    }
  }
  return { ds: dkList.slice(0, drs.length), rs: drs };
}

// Compute all required carry cores ONCE
const c10N = simCore({ q: 0.10, bufQ: 0.20 });
const c10W = simCore({ q: 0.10, bufQ: 0.20, tpMode: 'wick', tpFee: 0.0003 });
const c10Q = simCore({ q: 0.10, bufQ: 0.20, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 });
const c10OffN = simCore({ q: 0.10, bufQ: 0.20, lKillDrop: 0 });
const c10OffQ = simCore({ q: 0.10, bufQ: 0.20, lKillDrop: 0, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 });
const c08N = simCore({ q: 0.08, bufQ: 0.18 });
const c08W = simCore({ q: 0.08, bufQ: 0.18, tpMode: 'wick', tpFee: 0.0003 });
const c08Q = simCore({ q: 0.08, bufQ: 0.18, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 });
const c08BN = simCore({ q: 0.08, bufQ: 0.18, convPow: 1.0 });
const c08BQ = simCore({ q: 0.08, bufQ: 0.18, convPow: 1.0, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 });
const c08CN = simCore({ q: 0.08, bufQ: 0.18, greedLev: 1.5 });
const c15N = simCore({ q: 0.15, bufQ: 0.25 });
const c15Q = simCore({ q: 0.15, bufQ: 0.25, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 });
const cFN = { ds: c08N.ds, rs: c08N.rs.map((x, i) => 0.5 * x + 0.5 * c15N.rs[i]) };
const cFQ = { ds: c08Q.ds, rs: c08Q.rs.map((x, i) => 0.5 * x + 0.5 * c15Q.rs[i]) };
const ds = c10N.ds;
console.log(`[cores] computed 13 carry series (${ds.length}d) in ${((Date.now() - tStart) / 1000).toFixed(1)}s`);
symOhlc.clear(); snaps.length = 0;

// Load Wallet A across 21-24 + H1_25 + 18M_1m + UNSEEN Dec 2026 (token_scanner_90d/klines15m)
async function extractFromLd(ld, btcM, era, minTs = 0) {
  const fC = new Map(), gC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
  const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0), brAt = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50), trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 48; k < kl.length - 74; k++) {
      const ts = +kl[k][0]; if (ts < minTs) continue;
      const cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = (cl - r24) / r24 * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope, bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
      if (ts - (last[code] || 0) < HOUR) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03, dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex72 = null; const snaps2 = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav; const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) : Math.min(sl, o), pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100; if (!ex48) ex48 = { pxR, fAcc, bts, re: 'S' }; ex72 = { pxR, fAcc, bts, re: 'S' }; break; }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T' }; ex72 = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100;
        snaps2.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]);
        if (f === 48) ex48 = { pxR: curR, fAcc, bts, re: 'E' }; if (f === 72) ex72 = { pxR: curR, fAcc, bts, re: 'E' };
      }
      if (!ex48) continue;
      trs.push({ era, sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps: snaps2 });
    }
  }
  return trs;
}
const agg1hJson = (arr) => {
  const mp = new Map(); if (!Array.isArray(arr)) return [];
  for (const r of arr) { const ts = +r[0], o = +r[1], h = +r[2], lo = +r[3], c = +r[4], v = +r[5] || 0, qv = +r[6] || v * c; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } }
  return [...mp.values()].sort((a, b) => a[0] - b[0]);
};
async function load21() { const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json'))); const syms2 = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const ld = []; for (let i = 0; i < syms2.length; i += 25) { const ch = await Promise.all(syms2.slice(i, i + 25).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 180 && Array.isArray(fl) ? { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]])), '21-24'); }
async function loadH1() { const sm = new Map(); for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } } const syms2 = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort(); const agg1h = (csv) => { const mp = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }; const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; }; const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1h(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]); const ld = []; for (let i = 0; i < syms2.length; i += 12) { const ch = await Promise.all(syms2.slice(i, i + 12).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1h(kc)) bm.set(r[0], r); fl.push(...parseF(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 180 ? { sym, kl, fl } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, btcM, 'H1_25'); }
async function loadDec26() {
  const dr = path.join(CACHE, 'token_scanner_90d/klines15m');
  const files = (await fs.readdir(dr)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
  const btcM = new Map(); for (const r of agg1hJson(await readJson(path.join(dr, 'BTCUSDT.json')))) btcM.set(r[0], r[4]);
  const ld = [];
  for (let i = 0; i < files.length; i += 30) {
    const ch = await Promise.all(files.slice(i, i + 30).map(async (f) => {
      const sym = f.replace('.json', '');
      const [rawK, rawF] = await Promise.all([readJson(path.join(dr, f)), readJson(path.join(FUND, f))]);
      const kl = agg1hJson(rawK); if (kl.length < 180 || !Array.isArray(rawF)) return null;
      const fl = rawF.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t);
      return { sym, kl, fl };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  return extractFromLd(ld, btcM, 'DEC26', maxRaw18Ts + HOUR);
}
const [t21, tH1, tDec] = await Promise.all([load21(), loadH1(), loadDec26()]);
const t18 = raw18.map((t) => ({ era: '18M_1m', sym: t.sym, ts: t.ts, code: t.code, e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) }, ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] }, ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] }, snaps: t.snaps }));
const allWa = [...t21, ...tH1, ...t18, ...tDec].sort((a, b) => a.ts - b.ts);
console.log(`[wa] loaded ${allWa.length} trades (21-24:${t21.length}, H1:${tH1.length}, 18M:${t18.length}, UNSEEN_DEC26:${tDec.length}) in ${((Date.now() - tStart) / 1000).toFixed(1)}s`);

function simWA(coreRs, { mode = 'W6', maxOpen = 20, slotFrac = 0.05, buf = 0.10, uMax = 0.40, quad = false, endD = ds.length } = {}) {
  const useFs = mode === 'W3' || mode === 'W5' || mode === 'W6';
  const useTrail = mode === 'W6';
  const useMon = mode === 'W5' || mode === 'W6';
  const res = allWa.map((t) => {
    const slDist = Math.max(2, t.e.slDistPct), fee = quad ? 0.62 : 0.12, slPen = quad ? 20 : 0;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = (re === 'S' ? Math.max(-100, t.ex48.pxR - slPen) : t.ex48.pxR) + t.ex48.fAcc - (re === 'T' ? 0.09 : fee), hit = false, mfe = 0; const unr = new Map();
    for (const sn of t.snaps) {
      if (sn[17] >= t.ex48.bts) break;
      const dIdx = tsToD(sn[17]); if (dIdx >= 0 && dIdx < endD) unr.set(dIdx, Math.max(-100, sn[1] + sn[14] - fee * 0.5));
      if (sn[0] < 60 || sn[0] % 60 !== 0) continue;
      if (sn[2] > mfe) mfe = sn[2];
      if ((t.code === 'CAPITULATION_FLIP' || t.code === 'STRONG_SHORT') && sn[1] >= 40) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
      if (useTrail && mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
      if (useFs && t.code === 'FLIP_SHORT' && sn[13] / slDist < 0.35) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
      if (useMon && t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
    }
    if (!hit && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') { netR = (t.ex72.re === 'S' ? Math.max(-100, t.ex72.pxR - slPen) : t.ex72.pxR) + t.ex72.fAcc - fee; exTs = t.ex72.bts; }
    return { ...t, exTs, netR: Math.max(-100, netR), slDist, unr };
  });
  let eq = 10000, prevWc = 1 - buf, prevEq = 10000, ti = 0, leakD = 0, maxExp = 0; const open = [], act = new Set(), cd = new Map(), ch = [], drs = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { eq += open[i].m * open[i].netR / 100; cd.set(open[i].sym, open[i].exTs + 24 * HOUR); act.delete(open[i].sym); open.splice(i, 1); } };
  for (let di = 0; di < endD; di++) {
    const t00 = BASE_MS + di * DAY, t24 = t00 + DAY - 1; fl(t00);
    const nav00 = Math.max(10, eq + open.reduce((s, o) => s + o.lu, 0)), u00 = Math.min(1, open.reduce((s, o) => s + o.m, 0) / nav00);
    const wC = 1 - Math.max(buf, Math.min(uMax, u00)), cN = nav00 * wC; eq -= Math.abs(wC - prevWc) * nav00 * (quad ? 0.0028 : 0.0014); prevWc = wC;
    while (ti < res.length && res[ti].ts <= t24) {
      const t = res[ti++]; if (t.ts < t00) continue; fl(t.ts);
      if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
      if (t.code === 'CAPITULATION_FLIP' && ch.filter((x) => t.ts - x <= DAY).length >= 2) continue;
      let mult = t.slDist < 15 ? 0.35 : (t.slDist >= 25 ? 1.45 : 1);
      if (t.code === 'CAPITULATION_FLIP') { if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40; const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR).length; mult *= rc <= 1 ? 1 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35)); }
      // EXACT phase153/155 clamp(0.25, 1.80)!
      const rawM = nav00 * slotFrac * clamp(mult, 0.25, 1.80), avail = Math.max(0, Math.min(nav00 * uMax, nav00 - cN) - open.reduce((s, o) => s + o.m, 0));
      const m = Math.min(rawM, avail); if (m < Math.max(8, rawM * 0.5)) continue;
      act.add(t.sym); open.push({ ...t, m, lu: 0 }); if (t.code === 'CAPITULATION_FLIP') ch.push(t.ts);
    }
    const exp = (cN + open.reduce((s, o) => s + o.m, 0)) / nav00; if (exp > maxExp) maxExp = exp; if (exp > 1.0001) leakD++;
    fl(t24); eq += cN * (coreRs[di] || 0);
    let unr = 0; for (const o of open) { const u = o.unr.get(di); if (u !== undefined) o.lu = o.m * u / 100; unr += o.lu; }
    const ne = Math.max(10, eq + unr); drs.push((ne - prevEq) / prevEq); prevEq = ne;
  }
  return { drs, maxExp, leakD };
}

console.log('\n=== TABLE 1 RE-VERIFICATION (phase155): MONITOR ABLATION + UNSEEN DEC 2026 ===');
const m28W6 = simWA(c10N.rs, { mode: 'W6' }), m28W6Q = simWA(c10Q.rs, { mode: 'W6', quad: true });
const m28W6W3 = simWA(c10W.rs, { mode: 'W6' });
const m28W2 = simWA(c10N.rs, { mode: 'W2' }), m28W2Q = simWA(c10Q.rs, { mode: 'W2', quad: true });
const m28W3 = simWA(c10N.rs, { mode: 'W3' }), m28W3Q = simWA(c10Q.rs, { mode: 'W3', quad: true });
const m28W5 = simWA(c10N.rs, { mode: 'W5' }), m28W5Q = simWA(c10Q.rs, { mode: 'W5', quad: true });
const m28Off = simWA(c10OffN.rs, { mode: 'W6' }), m28OffQ = simWA(c10OffQ.rs, { mode: 'W6', quad: true });
const m29W6 = simWA(c08N.rs, { mode: 'W6' }), m29W6Q = simWA(c08Q.rs, { mode: 'W6', quad: true });
const m29W6W3 = simWA(c08W.rs, { mode: 'W6' });
const m29W2 = simWA(c08N.rs, { mode: 'W2' }), m29W2Q = simWA(c08Q.rs, { mode: 'W2', quad: true });
const m29W3 = simWA(c08N.rs, { mode: 'W3' }), m29W3Q = simWA(c08Q.rs, { mode: 'W3', quad: true });

console.log(`  INVARIANT: #28 maxExp=${m28W6.maxExp.toFixed(4)}x leakD=${m28W6.leakD} | #29 maxExp=${m29W6.maxExp.toFixed(4)}x leakD=${m29W6.leakD}`);
console.log(`  ORIG 2026-11-30 PARITY CHECK: #28 N7=$${metrics(m28W6.drs.slice(0, ORIG_D), ds.slice(0, ORIG_D)).e.toFixed(0)} W3=$${metrics(m28W6W3.drs.slice(0, ORIG_D), ds.slice(0, ORIG_D)).e.toFixed(0)} | #29 N7=$${metrics(m29W6.drs.slice(0, ORIG_D), ds.slice(0, ORIG_D)).e.toFixed(0)} W3=$${metrics(m29W6W3.drs.slice(0, ORIG_D), ds.slice(0, ORIG_D)).e.toFixed(0)}`);

const row1 = (nm, r, rQ, base, baseQ) => {
  const mq = metrics(rQ.drs, ds);
  const ex = base ? (() => { const b = bootPair(r.drs, base.drs), bq = bootPair(rQ.drs, baseQ.drs); return `| Q2x:$${(mq.e / 1e6).toFixed(2)}M/SR${mq.sr.toFixed(2)} | P(Eq)=${b.pEq.toFixed(1)}% P(SR)=${b.pSr.toFixed(1)}% (Q:${bq.pSr.toFixed(1)}%)`; })() : `| Q2x:$${(mq.e / 1e6).toFixed(2)}M/SR${mq.sr.toFixed(2)} | BASELINE`;
  pr(nm, r.drs, ds, ex);
};
row1('#28 LK_ON+W6 (LIVE)', m28W6, m28W6Q, null, null);
row1('#28 LK_ON+W2 (RED72)', m28W2, m28W2Q, m28W6, m28W6Q);
row1('#28 LK_ON+W3 (R72+FS)', m28W3, m28W3Q, m28W6, m28W6Q);
row1('#28 LK_ON+W5 (no TRAIL)', m28W5, m28W5Q, m28W6, m28W6Q);
row1('#28 LK_OFF+W6', m28Off, m28OffQ, m28W6, m28W6Q);
row1('#29 LK_ON+W6 (LIVE)', m29W6, m29W6Q, null, null);
row1('#29 LK_ON+W2 (RED72)', m29W2, m29W2Q, m29W6, m29W6Q);
row1('#29 LK_ON+W3 (R72+FS)', m29W3, m29W3Q, m29W6, m29W6Q);

console.log('\n=== TABLE 2 RE-VERIFICATION (phase153): UNION VARIANTS + UNSEEN DEC 2026 ===');
const uB = simWA(c08BN.rs, { mode: 'W6' }), uBQ = simWA(c08BQ.rs, { mode: 'W6', quad: true });
const uC = simWA(c08CN.rs, { mode: 'W6' });
const uF = simWA(cFN.rs, { mode: 'W6' }), uFQ = simWA(cFQ.rs, { mode: 'W6', quad: true });
const a10 = simWA(c08N.rs, { mode: 'W6', maxOpen: 10, slotFrac: 0.10 });
const row2 = (nm, r, rQ, base) => {
  const mq = rQ ? metrics(rQ.drs, ds) : null;
  const ex = base ? (() => { const b = bootPair(r.drs, base.drs); return `${mq ? `| Q2x:$${(mq.e / 1e6).toFixed(2)}M/SR${mq.sr.toFixed(2)} ` : ''}| P(Eq)=${b.pEq.toFixed(1)}% P(SR)=${b.pSr.toFixed(1)}%`; })() : `| W3:$${(metrics(m28W6W3.drs, ds).e / 1e6).toFixed(2)}M Q2x:$${(mq.e / 1e6).toFixed(2)}M/SR${mq.sr.toFixed(2)} | BASELINE`;
  pr(nm, r.drs, ds, ex);
};
row2('#28 LIVE A20+q=.10', m28W6, m28W6Q, null);
row2('A20+UNION-A (q=.08)', m29W6, m29W6Q, m28W6);
row2('A20+UNION-B (cp=1.0)', uB, uBQ, m28W6);
row2('A20+UNION-C (FNG1.5x)*', uC, null, m28W6);
row2('A20+UNION-F (50/50 M10+M5)', uF, uFQ, m28W6);
row2('A10+UNION-A (b10/u40)', a10, null, m28W6);
console.log(`\nPure Carry Cores Dec 1-25 2026 unseen: #27 q=.10 = ${(sliceRet(c10N.rs, ORIG_D, ds.length)).toFixed(2)}% | #29 q=.08 = ${(sliceRet(c08N.rs, ORIG_D, ds.length)).toFixed(2)}% | UNION-B = ${(sliceRet(c08BN.rs, ORIG_D, ds.length)).toFixed(2)}%`);
console.log(`Total elapsed: ${((Date.now() - tStart) / 1000).toFixed(1)}s`);
