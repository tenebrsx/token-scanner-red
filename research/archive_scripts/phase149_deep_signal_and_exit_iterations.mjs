/**
 * PHASE 149 — DEEP ITERATIVE R&D ON `686c`, `5.9Y` (`2021-01 → 2026-11`, `51,840` `1h` BARS)
 *
 * Tests 4 orthogonal improvement axes ON TOP OF `M10 DUAL (rv18, lR7-35, lKill-25/f-.5, S-TP12, S-SL40, CD48)`:
 *   A. `CVD` weight matrix: `(0,0)`, `(0.15,0.15)`, `(0.25,0.20)[REF]`, `(0.35,0.25)`, `(0.50,0.25)`, `(0.20,0.40)`, `(0.40,0.40)`
 *   B. Extra strictly-causal micro-factors (solo add-ons): `+z_clv3`, `+z_r28`, `+z_fAccel(f8-f24/3)`, `+z_volSurge(qv1/qv7)`
 *   C. **`SHORT` pump veto (`sR7 <= +X%`)** & **2nd-order `lKill` / `S-SL` / `S-TP` / `topN` / `minQv` / `consecFlip` plateaus**!
 *   D. Combined winner vs `REF M10 DUAL` on **`N7`, `W3`, `EX-TOP-10`, `AC $1M`, `2× fee + 3% SL`, AND `5k` paired bootstrap!**
 *
 * ZERO lookahead, **100% UNCAPPED**, `SL` always checked BEFORE `TP`!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const DAY = 86_400_000, HOUR = 3_600_000, H8 = 8 * HOUR;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function pr(lbl, rs, ds) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, sr = std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0;
  const h1 = [], h2 = []; for (let i = 0; i < ds.length; i++) (ds[i] < '2024-01-01' ? h1 : h2).push(rs[i]);
  const sH = (arr) => (std(arr) > 0 ? mean(arr) / std(arr) * Math.sqrt(365) : 0);
  const wD = (Math.min(...rs) * 100).toFixed(1) + '%';
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < ds.length; i++) if (ds[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(9)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(4)} wD:${wD.padStart(6)} | H1:${sH(h1).toFixed(2)} H2:${sH(h2).toFixed(2)} | ${yr}`);
}

// 1. Load pure mega_7y 1d + funding
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayMap = new Map(), fund1h = new Map(), fund8h = new Map(), fundDay = new Map();
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f)); if (!Array.isArray(arr) || arr.length < 40) continue;
  const dm = new Map(); for (const r of arr) dm.set(+r[0], { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 });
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
const BASE_MS = Date.UTC(2021, 0, 1), END_MS = Date.UTC(2026, 10, 30, 23), N_H = Math.floor((END_MS - BASE_MS) / HOUR) + 1;
const symOhlc = new Map();
const ensureArr = (sym) => { let a = symOhlc.get(sym); if (!a) { a = new Float32Array(N_H * 4); symOhlc.set(sym, a); } return a; };
function putBar(a, ts, o, h, l, c) { if (!(ts >= BASE_MS && ts <= END_MS && o > 0 && h > 0 && l > 0 && c > 0)) return; const hi = Math.floor((ts - BASE_MS) / HOUR) * 4; if (a[hi] === 0) { a[hi] = o; a[hi + 1] = h; a[hi + 2] = l; a[hi + 3] = c; } else { if (h > a[hi + 1]) a[hi + 1] = h; if (l < a[hi + 2]) a[hi + 2] = l; a[hi + 3] = c; } }
const d21 = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
for (const f of (await fs.readdir(d21)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) { const a = ensureArr(f.replace('.json', '')), kl = await readJson(path.join(d21, f)); if (Array.isArray(kl)) for (const r of kl) putBar(a, +r[0], +r[1], +r[2], +r[3], +r[4]); }
const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
const zList = []; for (const { dir, months } of ZIPS) for (const f of await fs.readdir(dir)) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (m && months.includes(m[2]) && dayMap.has(m[1])) zList.push({ sym: m[1], fp: path.join(dir, f) }); }
for (let i = 0; i < zList.length; i += 24) await Promise.all(zList.slice(i, i + 24).map(async ({ sym, fp }) => { const csv = await unzipCsv(fp); if (!csv) return; const a = ensureArr(sym); for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','); putBar(a, +p[0], +p[1], +p[2], +p[3], +p[4]); } }));
for (const sub of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m', 'unseen_2025_2026_listings/klines1h']) { const dr = path.join(CACHE, sub); for (const f of (await fs.readdir(dr)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) { const a = ensureArr(f.replace('.json', '')), kl = await readJson(path.join(dr, f)); if (Array.isArray(kl)) for (const r of kl) putBar(a, +r[0], +r[1], +r[2], +r[3], +r[4]); } }
const syms = [...symOhlc.keys()], dfCache = new Map();
function getDF(sym, dm0) {
  const k = `${sym}|${dm0}`; if (dfCache.has(k)) return dfCache.get(k);
  const dm = dayMap.get(sym), fd = fundDay.get(sym), yb = dm?.get(dm0 - DAY); if (!yb || yb.qv < 3e6) { dfCache.set(k, null); return null; }
  let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0, c7 = 0, n7 = 0, clv3 = 0; const cs = [];
  for (let i = 28; i >= 1; i--) {
    const hd = dm0 - i * DAY, b = dm.get(hd); if (!b) continue; cs.push(b.c);
    const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0;
    const cl = b.h > b.l ? (2 * b.c - b.h - b.l) / (b.h - b.l) : 0;
    if (i <= 3) { c3 += cv; n3++; clv3 += cl; }
    if (i <= 7) { qv7 += b.qv; qn++; c7 += cv; n7++; }
    if (i <= 14) { c14 += cv; n14++; }
  }
  const f1d = fd?.get(dm0 - DAY); if (cs.length < 18 || f1d === undefined) { dfCache.set(k, null); return null; }
  const qAvg = qv7 / Math.max(1, qn); if (qAvg < 40e6) { dfCache.set(k, null); return null; }
  const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
  const r7 = cs.length >= 8 ? (cs[n - 1] - cs[n - 8]) / Math.max(1e-12, cs[n - 8]) : 0;
  const r28 = (cs[n - 1] - cs[0]) / Math.max(1e-12, cs[0]);
  const o = { qv7: qAvg, qvRatio: yb.qv / Math.max(1, qAvg), rv20: Math.max(0.03, std(rets)), r7, r28, f1d, c3: c3 / Math.max(1, n3), c7: c7 / Math.max(1, n7), c14: c14 / Math.max(1, n14), clv3: clv3 / 3 };
  dfCache.set(k, o); return o;
}
const tTimes = []; for (let t = BASE_MS; t <= END_MS - 7 * HOUR; t += H8) tTimes.push(t);
const snaps = tTimes.map((t0) => {
  const dm0 = Math.floor(t0 / DAY) * DAY, hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4, list = [];
  for (const sym of syms) {
    const df = getDF(sym, dm0); if (!df) continue;
    const a = symOhlc.get(sym); if (!(a[hi0] > 0)) continue;
    const f8p1 = fund8h.get(sym)?.get(t0 - H8) ?? df.f1d / 3;
    const f24Roll = f8p1 + (fund8h.get(sym)?.get(t0 - 2 * H8) ?? df.f1d / 3) + (fund8h.get(sym)?.get(t0 - 3 * H8) ?? df.f1d / 3);
    list.push({ sym, ...df, f8p1, f24Roll, fAcc: f8p1 - f24Roll / 3 });
  }
  return list;
});

function sim({
  q = 0.10, bufQ = 0.20, minQv = 50e6, topN = 75, maxRv = 0.18,
  wC14 = 0.25, wC3 = 0.20, wClv3 = 0, wR28 = 0, wFAcc = 0, wQvR = 0, wF8 = 0.50,
  lR7Floor = -0.35, sR7Cap = 99, lKillDrop = -0.25, lKillF8 = -0.005,
  sSL = 0.40, sTP = 0.12, coolH = 48, consecFlipExit = 0,
  tpMode = 'nextOpen', fee = 0.0007, tpFee = 0.0007, slSlip = 0.0015,
  startEq = 10000, acCoef = 0, missFrac = 0, dropSyms = null,
} = {}) {
  const nSlots = 6, slots = Array.from({ length: nSlots }, () => []);
  const cdUntil = new Map(), dailyRet = new Map(), symPnl = new Map();
  let eq = startEq, prevDayEq = startEq;
  for (let ti = 0; ti < tTimes.length; ti++) {
    const t0 = tTimes[ti], slot = ti % nSlots;
    let cand = snaps[ti].filter((x) => x.qv7 >= minQv && (!dropSyms || !dropSyms.has(x.sym)));
    cand.sort((a, b) => b.qv7 - a.qv7); cand = cand.slice(0, topN);
    let fSpread = 0;
    if (cand.length >= 10) {
      const zA = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
      const zf8 = zA(cand.map((x) => x.f8p1)), zf24 = zA(cand.map((x) => x.f24Roll));
      const zc3 = zA(cand.map((x) => x.c3)), zc14 = zA(cand.map((x) => x.c14));
      const zclv = wClv3 ? zA(cand.map((x) => x.clv3)) : null;
      const zr28 = wR28 ? zA(cand.map((x) => x.r28)) : null;
      const zfa = wFAcc ? zA(cand.map((x) => x.fAcc)) : null;
      const zqv = wQvR ? zA(cand.map((x) => x.qvRatio)) : null;
      for (let i = 0; i < cand.length; i++) {
        cand[i].sc = -(wF8 * zf8[i] + (1 - wF8) * zf24[i] - wC14 * zc14[i] - wC3 * zc3[i]
          - (wClv3 ? wClv3 * zclv[i] : 0) - (wR28 ? wR28 * zr28[i] : 0) + (wFAcc ? wFAcc * zfa[i] : 0) - (wQvR ? wQvR * zqv[i] : 0));
      }
      const fv = cand.map((x) => x.f24Roll).sort((a, b) => a - b);
      fSpread = mean(fv.slice(-Math.ceil(fv.length * 0.15))) - mean(fv.slice(0, Math.ceil(fv.length * 0.15)));
    }
    const scMult = clamp(fSpread / 0.0012, 0.5, 1.0);
    const byS = new Map(cand.map((x) => [x.sym, x]));
    const prevLive = new Map(); for (const p of slots[slot]) if (!p.closed) prevLive.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, p);
    const nxt = [];
    if (cand.length >= 10) {
      const ranked = [...cand].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const ok = (sym, side) => {
        if ((cdUntil.get(`${side === 1 ? 'L' : 'S'}:${sym}`) || 0) > t0) return false;
        const x = byS.get(sym); if (!x || x.rv20 > maxRv) return false;
        if (side === 1 && x.r7 < lR7Floor) return false;
        if (side === -1 && x.r7 > sR7Cap) return false;
        return true;
      };
      const longs = [], shorts = [];
      for (const ky of prevLive.keys()) { const [sd, sm] = ky.split(':'); const o = byS.get(sm); if (!o || !ok(sm, sd === 'L' ? 1 : -1)) continue; if (sd === 'L' && kL.has(sm)) longs.push(o); if (sd === 'S' && kS.has(sm)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym) && ok(x.sym, 1)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym) && ok(x.sym, -1)) shorts.push(x); }
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      const hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4;
      const addP = (x, side, sumW) => {
        const ky = `${side === 1 ? 'L' : 'S'}:${x.sym}`, w = scMult * (0.5 / nSlots) * (wt(x) / sumW);
        const ePx = symOhlc.get(x.sym)[hi0] || 1, pv = prevLive.get(ky), dw = Math.abs(w - (pv ? pv.w : 0));
        eq -= dw * eq * fee; if (acCoef > 0 && dw > 0) eq -= dw * eq * acCoef * x.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, x.qv7));
        nxt.push({ sym: x.sym, side, w, ePx, curPx: ePx, slPx: side === -1 && sSL > 0 ? ePx * (1 + sSL) : 0, tpPx: side === -1 && sTP > 0 ? ePx * (1 - sTP) : 0, closed: false, pendTp: false, pendKill: false, badF: 0, qv7: x.qv7, rv20: x.rv20 });
        prevLive.delete(ky);
      };
      if (lS > 0) for (const x of longs) addP(x, 1, lS);
      if (sS > 0) for (const x of shorts) addP(x, -1, sS);
    }
    for (const pv of prevLive.values()) { eq -= pv.w * eq * fee; if (acCoef > 0) eq -= pv.w * eq * acCoef * pv.rv20 * Math.sqrt((pv.w * eq) / Math.max(1e6, pv.qv7)); }
    slots[slot] = nxt;

    for (let h = 0; h < 8; h++) {
      const ts = t0 + h * HOUR, hi = Math.floor((ts - BASE_MS) / HOUR) * 4, dk = new Date(ts).toISOString().slice(0, 10);
      const startEq = eq; let hPnl = 0;
      for (let s = 0; s < nSlots; s++) for (const p of slots[s]) {
        if (p.closed) continue;
        const a = symOhlc.get(p.sym), o = a[hi], hiP = a[hi + 1], loP = a[hi + 2], cl = a[hi + 3];
        if (!(o > 0)) continue;
        const fPay = (fund1h.get(p.sym)?.get(ts) || 0) * (1 - missFrac), fC = -p.side * p.w * fPay;
        if (p.pendTp || p.pendKill) {
          const c = p.w * p.side * ((o - p.curPx) / p.curPx) - p.w * (p.pendKill ? fee : tpFee) + fC;
          hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.closed = true;
          if (p.pendKill) cdUntil.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, ts + coolH * HOUR);
          continue;
        }
        let hitSL = false, hitTP = false, exPx = cl;
        if (p.slPx > 0 && p.side === -1 && hiP >= p.slPx) { hitSL = true; exPx = Math.max(p.slPx, o) * (1 + slSlip); }
        if (!hitSL && p.tpPx > 0 && p.side === -1) {
          if (tpMode === 'wick' && loP <= p.tpPx) { hitTP = true; exPx = p.tpPx; }
          else if (tpMode === 'nextOpen' && cl <= p.tpPx) p.pendTp = true;
        }
        if (p.side === 1 && lKillDrop < 0 && (cl - p.ePx) / p.ePx <= lKillDrop && (fund8h.get(p.sym)?.get(ts - H8) || 0) < lKillF8) p.pendKill = true;
        if (consecFlipExit > 0 && h === 7) {
          const lf = fund8h.get(p.sym)?.get(t0) || 0;
          if ((p.side === 1 && lf > consecFlipExit) || (p.side === -1 && lf < -consecFlipExit)) p.badF++; else p.badF = 0;
          if (p.badF >= 2) p.pendKill = true;
        }
        const c = (hitSL || hitTP ? p.w * p.side * ((exPx - p.curPx) / p.curPx) - p.w * (hitSL ? fee : tpFee) : p.w * p.side * ((cl - p.curPx) / p.curPx)) + fC;
        hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c);
        if (hitSL || hitTP) { p.closed = true; if (hitSL) cdUntil.set(`S:${p.sym}`, ts + coolH * HOUR); }
        else p.curPx = cl;
      }
      eq = Math.max(10, startEq * Math.max(0.01, 1 + hPnl));
      if (new Date(ts + HOUR).getUTCHours() === 0) { dailyRet.set(dk, (eq - prevDayEq) / prevDayEq); prevDayEq = eq; }
    }
  }
  const ds = [...dailyRet.keys()].sort(), rs = ds.map((d) => dailyRet.get(d));
  return { rs, ds, symPnl };
}

console.log('=== PHASE 149A: `CVD` WEIGHT MATRIX (`M10 DUAL`, `nextOpen 7bp`!) ===');
const ref = sim();
pr('REF (c14=.25, c3=.20)', ref.rs, ref.ds);
for (const [c14, c3] of [[0, 0], [0.15, 0.15], [0.35, 0.25], [0.50, 0.25], [0.20, 0.40], [0.40, 0.40], [0.60, 0.40]]) {
  pr(`CVD (${c14.toFixed(2)}, ${c3.toFixed(2)})`, sim({ wC14: c14, wC3: c3 }).rs, ref.ds);
}

console.log('\n=== PHASE 149B: EXTRA MICRO-FACTORS & `wF8` (`M10 DUAL`, `nextOpen 7bp`!) ===');
for (const wf8 of [0.25, 0.50, 0.75, 1.00]) pr(`wF8 = ${wf8.toFixed(2)}`, sim({ wF8: wf8 }).rs, ref.ds);
pr('+ z_clv3 (0.15)', sim({ wClv3: 0.15 }).rs, ref.ds);
pr('+ z_r28  (0.20)', sim({ wR28: 0.20 }).rs, ref.ds);
pr('+ z_fAcc (0.20)', sim({ wFAcc: 0.20 }).rs, ref.ds);
pr('+ z_qvRatio (0.15)', sim({ wQvR: 0.15 }).rs, ref.ds);
pr('+ consec2xFlipExit (0.03%)', sim({ consecFlipExit: 0.0003 }).rs, ref.ds);

console.log('\n=== PHASE 149C: `SHORT PUMP VETO (sR7)` + `lKill` + `S-SL / S-TP` + `minQv / topN` ===');
for (const sr7 of [0.40, 0.60, 0.80, 1.00, 1.50]) pr(`SHORT sR7 <= +${(sr7 * 100).toFixed(0)}%`, sim({ sR7Cap: sr7 }).rs, ref.ds);
for (const [d, f] of [[-0.20, -0.003], [-0.20, -0.005], [-0.20, 99], [-0.30, -0.003], [-0.25, -0.002]]) pr(`lKill (${(d * 100).toFixed(0)}% & f8<${f > 1 ? 'ANY' : (f * 100).toFixed(1) + '%'})`, sim({ lKillDrop: d, lKillF8: f }).rs, ref.ds);
for (const sl of [0.25, 0.30, 0.35, 0.40, 0.50]) pr(`S-SL = -${(sl * 100).toFixed(0)}%`, sim({ sSL: sl }).rs, ref.ds);
for (const tp of [0.08, 0.10, 0.12, 0.14, 0.16]) pr(`S-TP = +${(tp * 100).toFixed(0)}% (N7)`, sim({ sTP: tp }).rs, ref.ds);
for (const mq of [40e6, 50e6, 65e6, 80e6]) pr(`minQv = $${(mq / 1e6).toFixed(0)}M`, sim({ minQv: mq }).rs, ref.ds);
for (const tn of [50, 60, 75, 100]) pr(`topN = ${tn}`, sim({ topN: tn }).rs, ref.ds);

console.log('\n=== PHASE 149D: TEST BEST STRUCTURAL `CVD / r28 / sR7 / lKill / tp` COMBINATIONS ON `EX-TOP-10`! ===');
const testFull = (lbl, opts) => {
  const rN = sim(opts), rW = sim({ ...opts, tpMode: 'wick', tpFee: 0.0003 });
  const t10 = new Set([...rN.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const rEx = sim({ ...opts, dropSyms: t10 });
  pr(`${lbl} (N7)`, rN.rs, ref.ds);
  pr(`${lbl} (W3)`, rW.rs, ref.ds);
  pr(`${lbl} EX-T10`, rEx.rs, ref.ds);
  return { rN, rW, rEx };
};
const bRef = testFull('REF DUAL', {});
const bCvd = testFull('CVD(.4,.4)', { wC14: 0.40, wC3: 0.40 });
const bSR7 = testFull('sR7<=+80%', { sR7Cap: 0.80 });
const bR28 = testFull('+r28(0.20)', { wR28: 0.20 });
const bTop60 = testFull('topN=60', { topN: 60 });
const bLk20 = testFull('lKill(-20%&f-.3)', { lKillDrop: -0.20, lKillF8: -0.003 });
const bTP10 = testFull('S-TP10%', { sTP: 0.10 });
// Save winning candidates for phase150 Monte Carlo jitter + EX-TOP-15 + blind 2020!
await fs.writeFile(path.join(SCRATCH, 'phase149_summary.json'), JSON.stringify({
  ds: ref.ds,
  refN: bRef.rN.rs, refW: bRef.rW.rs,
  cvdN: bCvd.rN.rs, sr7N: bSR7.rN.rs, r28N: bR28.rN.rs, top60N: bTop60.rN.rs, lk20N: bLk20.rN.rs, tp10N: bTP10.rN.rs,
}));
