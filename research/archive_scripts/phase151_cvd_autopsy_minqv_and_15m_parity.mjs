/**
 * PHASE 151 — RUTHLESS `CVD` ANTI-ILLUSION AUDIT, `minQv` CAPACITY PLATEAU,
 *             `15m vs 60m` EXACT FILL PARITY, `vwCVD` / `cvdRank` / `t-2..t-3 LAG`,
 *             AND `FUND+CVD` SEPARATE-BOOK vs JOINT Z-SCORE COMPARISON!
 *
 * `686` coins, `5.9Y` (`2021-01 → 2026-11`), `51,840` `1h` bars, **100% UNCAPPED**, `SL` before `TP`!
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
const DAY = 86_400_000, HOUR = 3_600_000, H8 = 8 * HOUR, M15 = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const corr = (a, b) => {
  const n = Math.min(a.length, b.length); if (n < 5) return 0;
  const ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n));
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
};
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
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
  console.log(`  ${lbl.padEnd(36)} | $${m.e.toFixed(0).padStart(9)} | ${m.cagr.toFixed(0).padStart(3)}% | DD${m.dd.toFixed(1).padStart(4)}% | SR${m.sr.toFixed(2).padStart(5)} | Cal${m.cal.toFixed(2).padStart(4)} wD:${(m.wD.toFixed(1) + '%').padStart(6)} | H1:${m.h1.toFixed(2)} H2:${m.h2.toFixed(2)} | ${yr}${extra ? ' ' + extra : ''}`);
}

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
// Load DefiLlama stables (strictly t-1 causal)
const stblRaw = await readJson(path.join(CACHE, 'frontier_data/defillama_stables.json'));
const stblMap = new Map();
if (Array.isArray(stblRaw)) for (const [ts, v] of stblRaw) stblMap.set(Math.floor(+ts / DAY) * DAY, +v);
const stblChg30 = (dm0) => { const v1 = stblMap.get(dm0 - DAY), v0 = stblMap.get(dm0 - 31 * DAY); return v1 > 0 && v0 > 0 ? (v1 - v0) / v0 : null; };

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
function getDF(sym, dm0, cvdLag = 1) {
  const k = `${sym}|${dm0}|${cvdLag}`; if (dfCache.has(k)) return dfCache.get(k);
  const dm = dayMap.get(sym), fd = fundDay.get(sym), yb = dm?.get(dm0 - DAY); if (!yb || yb.qv < 3e6) { dfCache.set(k, null); return null; }
  let qv7 = 0, qn = 0;
  let c1 = 0, c3 = 0, n3 = 0, c7 = 0, n7 = 0, c14 = 0, n14 = 0, c21 = 0, n21 = 0;
  let tb3 = 0, q3 = 0, tb14 = 0, q14 = 0;
  const cs = [];
  for (let i = 22; i >= 1; i--) {
    const hd = dm0 - i * DAY, b = dm.get(hd); if (!b) continue; cs.push(b.c);
    if (i <= 7) { qv7 += b.qv; qn++; }
  }
  for (let i = 20 + cvdLag; i >= cvdLag; i--) {
    const hd = dm0 - i * DAY, b = dm.get(hd); if (!b || !(b.qv > 0)) continue;
    const cv = (2 * b.tbq - b.qv) / b.qv, off = i - cvdLag + 1;
    if (off === 1) c1 = cv;
    if (off <= 3) { c3 += cv; n3++; tb3 += 2 * b.tbq - b.qv; q3 += b.qv; }
    if (off <= 7) { c7 += cv; n7++; }
    if (off <= 14) { c14 += cv; n14++; tb14 += 2 * b.tbq - b.qv; q14 += b.qv; }
    if (off <= 21) { c21 += cv; n21++; }
  }
  const f1d = fd?.get(dm0 - DAY); if (cs.length < 15 || f1d === undefined) { dfCache.set(k, null); return null; }
  const qAvg = qv7 / Math.max(1, qn); if (qAvg < 40e6) { dfCache.set(k, null); return null; }
  const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
  const r7 = cs.length >= 8 ? (cs[n - 1] - cs[n - 8]) / Math.max(1e-12, cs[n - 8]) : 0;
  const o = {
    qv7: qAvg, rv20: Math.max(0.03, std(rets)), r7, f1d,
    c1, c3: c3 / Math.max(1, n3), c7: c7 / Math.max(1, n7),
    c14: c14 / Math.max(1, n14), c21: c21 / Math.max(1, n21),
    vw3: q3 > 0 ? tb3 / q3 : 0, vw14: q14 > 0 ? tb14 / q14 : 0,
  };
  dfCache.set(k, o); return o;
}

const tTimes = []; for (let t = BASE_MS; t <= END_MS - 7 * HOUR; t += H8) tTimes.push(t);
function buildSnaps(cvdLag = 1) {
  return tTimes.map((t0) => {
    const dm0 = Math.floor(t0 / DAY) * DAY, hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4, list = [];
    for (const sym of syms) {
      const df = getDF(sym, dm0, cvdLag); if (!df) continue;
      const a = symOhlc.get(sym); if (!(a[hi0] > 0)) continue;
      const f8p1 = fund8h.get(sym)?.get(t0 - H8) ?? df.f1d / 3;
      const f24Roll = f8p1 + (fund8h.get(sym)?.get(t0 - 2 * H8) ?? df.f1d / 3) + (fund8h.get(sym)?.get(t0 - 3 * H8) ?? df.f1d / 3);
      list.push({ sym, ...df, f8p1, f24Roll });
    }
    return list;
  });
}
const snapsL1 = buildSnaps(1);
let snapsL2 = null, snapsL3 = null;

function zClip(vs) { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); }
function rNorm(vs) {
  const n = vs.length, idx = vs.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array(n); for (let r = 0; r < n; r++) out[idx[r][1]] = (r / Math.max(1, n - 1)) * 2 - 1;
  return out;
}

function sim({
  snaps = snapsL1, wF = 1.0, wC14 = 0.60, wC3 = 0.40, wC1 = 0, wC7 = 0, wC21 = 0,
  useVw = false, useRank = false, q = 0.10, bufQ = 0.20, minQv = 50e6, topN = 75,
  maxRv = 0.18, lR7Floor = -0.35, lKillDrop = -0.25, lKillF8 = -0.005,
  sSL = 0.40, tpLadder = [[0.12, 1.0]], coolH = 48, convPow = 0.5, rvPow = 1.0,
  stablesScaleNeg = 1.0, tpMode = 'nextOpen', fee = 0.0007, tpFee = 0.0007, slSlip = 0.0015,
  startEq = 10000, acCoef = 0, dropSyms = null,
} = {}) {
  const nSlots = 6, slots = Array.from({ length: nSlots }, () => []);
  const cdUntil = new Map(), dailyRet = new Map(), symPnl = new Map();
  let eq = startEq, prevDayEq = startEq;
  for (let ti = 0; ti < tTimes.length; ti++) {
    const t0 = tTimes[ti], dm0 = Math.floor(t0 / DAY) * DAY, slot = ti % nSlots;
    let cand = snaps[ti].filter((x) => x.qv7 >= minQv && (!dropSyms || !dropSyms.has(x.sym)));
    cand.sort((a, b) => b.qv7 - a.qv7); cand = cand.slice(0, topN);
    let fSpread = 0;
    if (cand.length >= 10) {
      const fn = useRank ? rNorm : zClip;
      const zf8 = fn(cand.map((x) => x.f8p1)), zf24 = fn(cand.map((x) => x.f24Roll));
      const zc1 = wC1 ? fn(cand.map((x) => x.c1)) : null;
      const zc3 = wC3 ? fn(cand.map((x) => (useVw ? x.vw3 : x.c3))) : null;
      const zc7 = wC7 ? fn(cand.map((x) => x.c7)) : null;
      const zc14 = wC14 ? fn(cand.map((x) => (useVw ? x.vw14 : x.c14))) : null;
      const zc21 = wC21 ? fn(cand.map((x) => x.c21)) : null;
      for (let i = 0; i < cand.length; i++) {
        cand[i].sc = -(
          wF * (0.5 * zf8[i] + 0.5 * zf24[i])
          - (wC14 ? wC14 * zc14[i] : 0) - (wC3 ? wC3 * zc3[i] : 0)
          - (wC1 ? wC1 * zc1[i] : 0) - (wC7 ? wC7 * zc7[i] : 0) - (wC21 ? wC21 * zc21[i] : 0)
        );
      }
      const fv = cand.map((x) => x.f24Roll).sort((a, b) => a - b);
      fSpread = mean(fv.slice(-Math.ceil(fv.length * 0.15))) - mean(fv.slice(0, Math.ceil(fv.length * 0.15)));
    }
    let scMult = clamp(fSpread / 0.0012, 0.5, 1.0);
    if (stablesScaleNeg < 1) { const sc30 = stblChg30(dm0); if (sc30 !== null && sc30 < 0) scMult *= stablesScaleNeg; }
    const byS = new Map(cand.map((x) => [x.sym, x]));
    const prevLive = new Map(); for (const p of slots[slot]) if (!p.closed && p.w > 1e-8) prevLive.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, p);
    const nxt = [];
    if (cand.length >= 10) {
      const ranked = [...cand].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const ok = (sym, side) => { if ((cdUntil.get(`${side === 1 ? 'L' : 'S'}:${sym}`) || 0) > t0) return false; const x = byS.get(sym); if (!x || x.rv20 > maxRv) return false; if (side === 1 && x.r7 < lR7Floor) return false; return true; };
      const longs = [], shorts = [];
      for (const ky of prevLive.keys()) { const [sd, sm] = ky.split(':'); const o = byS.get(sm); if (!o || !ok(sm, sd === 'L' ? 1 : -1)) continue; if (sd === 'L' && kL.has(sm)) longs.push(o); if (sd === 'S' && kS.has(sm)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym) && ok(x.sym, 1)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym) && ok(x.sym, -1)) shorts.push(x); }
      const wt = (x) => (convPow > 0 ? Math.max(0.25, Math.abs(x.sc)) ** convPow : 1) / (x.rv20 ** rvPow);
      const lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      const hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4;
      const addP = (x, side, sumW) => {
        const ky = `${side === 1 ? 'L' : 'S'}:${x.sym}`, w = scMult * (0.5 / nSlots) * (wt(x) / sumW);
        const ePx = symOhlc.get(x.sym)[hi0] || 1, pv = prevLive.get(ky), dw = Math.abs(w - (pv ? pv.w : 0));
        eq -= dw * eq * fee; if (acCoef > 0 && dw > 0) eq -= dw * eq * acCoef * x.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, x.qv7));
        const rgs = side === -1 ? tpLadder.map(([pct, frac]) => ({ tpPx: ePx * (1 - pct), w: w * frac, hit: false, pend: false })) : [];
        nxt.push({ sym: x.sym, side, w, ePx, curPx: ePx, slPx: side === -1 && sSL > 0 ? ePx * (1 + sSL) : 0, rgs, closed: false, pendKill: false, qv7: x.qv7, rv20: x.rv20 });
        prevLive.delete(ky);
      };
      if (lS > 0) for (const x of longs) addP(x, 1, lS);
      if (sS > 0) for (const x of shorts) addP(x, -1, sS);
    }
    for (const pv of prevLive.values()) { eq -= pv.w * eq * fee; if (acCoef > 0) eq -= pv.w * eq * acCoef * pv.rv20 * Math.sqrt((pv.w * eq) / Math.max(1e6, pv.qv7)); }
    slots[slot] = nxt;
    for (let h = 0; h < 8; h++) {
      const ts = t0 + h * HOUR, hi = Math.floor((ts - BASE_MS) / HOUR) * 4, dk = new Date(ts).toISOString().slice(0, 10);
      const sEq = eq; let hPnl = 0;
      for (let s = 0; s < nSlots; s++) for (const p of slots[s]) {
        if (p.closed || p.w <= 1e-8) continue;
        const a = symOhlc.get(p.sym), o = a[hi], hiP = a[hi + 1], loP = a[hi + 2], cl = a[hi + 3];
        if (!(o > 0)) continue;
        const fPay = fund1h.get(p.sym)?.get(ts) || 0, fC = -p.side * p.w * fPay;
        if (p.pendKill) {
          const c = p.w * p.side * ((o - p.curPx) / p.curPx) - p.w * fee + fC;
          hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.closed = true; p.w = 0;
          cdUntil.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, ts + coolH * HOUR); continue;
        }
        let c = 0;
        if (p.side === -1 && tpMode === 'nextOpen') {
          for (const rg of p.rgs) if (!rg.hit && rg.pend && p.w > 1e-8) {
            const rw = Math.min(rg.w, p.w); c += rw * (-1) * ((o - p.curPx) / p.curPx) - rw * tpFee + rw * fPay; p.w -= rw; rg.hit = true;
          }
          if (p.w <= 1e-8) { hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.closed = true; continue; }
        }
        if (p.side === -1 && p.slPx > 0 && hiP >= p.slPx) {
          const xp = Math.max(p.slPx, o) * (1 + slSlip);
          c += p.w * (-1) * ((xp - p.curPx) / p.curPx) - p.w * fee + p.w * fPay;
          hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.closed = true; p.w = 0;
          cdUntil.set(`S:${p.sym}`, ts + coolH * HOUR); continue;
        }
        if (p.side === -1) {
          for (const rg of p.rgs) if (!rg.hit && p.w > 1e-8) {
            if (tpMode === 'wick' && loP <= rg.tpPx) { const rw = Math.min(rg.w, p.w); c += rw * (-1) * ((rg.tpPx - p.curPx) / p.curPx) - rw * tpFee + rw * fPay; p.w -= rw; rg.hit = true; }
            else if (tpMode === 'nextOpen' && cl <= rg.tpPx) rg.pend = true;
          }
          if (p.w <= 1e-8) { hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.closed = true; continue; }
        }
        if (p.side === 1 && lKillDrop < 0 && (cl - p.ePx) / p.ePx <= lKillDrop && (fund8h.get(p.sym)?.get(ts - H8) || 0) < lKillF8) p.pendKill = true;
        c += p.w * p.side * ((cl - p.curPx) / p.curPx) - p.side * p.w * fPay;
        hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.curPx = cl;
      }
      eq = Math.max(10, sEq * Math.max(0.01, 1 + hPnl));
      if (new Date(ts + HOUR).getUTCHours() === 0) { dailyRet.set(dk, (eq - prevDayEq) / prevDayEq); prevDayEq = eq; }
    }
  }
  const ds = [...dailyRet.keys()].sort(), rs = ds.map((d) => dailyRet.get(d));
  return { rs, ds, symPnl };
}

console.log('=== PHASE 151A: `CVD` ANTI-ILLUSION (`t-2/t-3 LAG`, WINDOW DECOMP, `vwCVD`, `RANK`, `ρ`) ===');
const rFund = sim({ wF: 1, wC14: 0, wC3: 0 });
const rCvd = sim({ wF: 0, wC14: 1.0, wC3: 0.75 });
const rCh = sim({ wF: 1, wC14: 0.60, wC3: 0.40 });
const rSep = rFund.rs.map((x, i) => 0.5 * x + 0.5 * rCvd.rs[i]);
console.log(`  Daily corr ρ(PURE_FUND, PURE_CVD) = ${corr(rFund.rs, rCvd.rs).toFixed(3)}`);
pr('PURE FUND (1, 0, 0)', rFund.rs, rFund.ds);
pr('PURE CVD  (0, 1.0, 0.75)', rCvd.rs, rCvd.ds);
pr('50/50 SEPARATE (FUND + CVD)', rSep, rFund.ds);
pr('JOINT C(.60, .40) [t-1]', rCh.rs, rCh.ds);
snapsL2 = buildSnaps(2); snapsL3 = buildSnaps(3);
pr('JOINT C(.60, .40) [CVD LAG t-2]', sim({ snaps: snapsL2 }).rs, rCh.ds);
pr('JOINT C(.60, .40) [CVD LAG t-3]', sim({ snaps: snapsL3 }).rs, rCh.ds);
pr('PURE CVD [LAG t-2]', sim({ snaps: snapsL2, wF: 0, wC14: 1.0, wC3: 0.75 }).rs, rCh.ds);
pr('ONLY cvd1  (1.0)', sim({ wC14: 0, wC3: 0, wC1: 1.0 }).rs, rCh.ds);
pr('ONLY cvd3  (1.0)', sim({ wC14: 0, wC3: 1.0 }).rs, rCh.ds);
pr('ONLY cvd7  (1.0)', sim({ wC14: 0, wC3: 0, wC7: 1.0 }).rs, rCh.ds);
pr('ONLY cvd14 (1.0)', sim({ wC14: 1.0, wC3: 0 }).rs, rCh.ds);
pr('ONLY cvd21 (1.0)', sim({ wC14: 0, wC3: 0, wC21: 1.0 }).rs, rCh.ds);
pr('vwCVD (.60, .40) [VOL-WEIGHTED]', sim({ useVw: true }).rs, rCh.ds);
pr('RANK C(.60, .40) [OUTLIER-PROOF]', sim({ useRank: true }).rs, rCh.ds);
pr('vwCVD + RANK (.60, .40)', sim({ useVw: true, useRank: true }).rs, rCh.ds);
pr('JOINT C(.60, .40) [BTC CORR]', rCh.rs, rCh.ds);
// BTC correlation check
const btcDm = dayMap.get('BTCUSDT');
const btcRs = rCh.ds.map((d) => { const dm0 = Date.parse(d + 'T00:00:00Z'), b = btcDm?.get(dm0); return b && b.o > 0 ? (b.c - b.o) / b.o : 0; });
console.log(`  BTC corr: C(.60,.40)=${corr(rCh.rs, btcRs).toFixed(3)}, PURE_CVD=${corr(rCvd.rs, btcRs).toFixed(3)}, PURE_FUND=${corr(rFund.rs, btcRs).toFixed(3)}`);

console.log('\n=== PHASE 151B: `minQv` LIQUIDITY & `AC $1M` CAPACITY PLATEAU (`C(.60,.40)`) ===');
for (const mq of [40e6, 50e6, 65e6, 80e6, 100e6, 125e6, 150e6]) {
  const rN = sim({ minQv: mq }), rW = sim({ minQv: mq, tpMode: 'wick', tpFee: 0.0003 });
  const rAc = sim({ minQv: mq, startEq: 1e6, acCoef: 0.7 });
  const t10 = new Set([...rN.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
  const rEx = sim({ minQv: mq, dropSyms: t10 });
  const mW = metrics(rW.rs, rW.ds), mAc = metrics(rAc.rs, rAc.ds), mEx = metrics(rEx.rs, rEx.ds);
  pr(`minQv $${(mq / 1e6).toFixed(0).padStart(3)}M (N7)`, rN.rs, rN.ds, `| W3:$${(mW.e / 1e6).toFixed(2)}M/SR${mW.sr.toFixed(2)} AC1M:$${(mAc.e / 1e3).toFixed(0)}k/SR${mAc.sr.toFixed(2)} EX10:$${(mEx.e / 1e3).toFixed(0)}k/SR${mEx.sr.toFixed(2)}`);
}

console.log('\n=== PHASE 151C: `topN`, `q`, `convPow`, `rvPow`, `PARTIAL TP`, `STABLES 30d<0` ===');
for (const tn of [40, 50, 60, 75, 100]) pr(`topN = ${tn} (qv50)`, sim({ topN: tn }).rs, rCh.ds);
for (const qv of [0.08, 0.10, 0.12, 0.15]) pr(`q = ${qv.toFixed(2)} b=${(qv + 0.10).toFixed(2)} (qv50)`, sim({ q: qv, bufQ: qv + 0.10 }).rs, rCh.ds);
for (const [cp, rp] of [[0, 1.0], [0.5, 1.0], [1.0, 1.0], [0.5, 0.5], [0.5, 0]]) pr(`convPow=${cp} rvPow=${rp}`, sim({ convPow: cp, rvPow: rp }).rs, rCh.ds);
pr('TP10 (N7)', sim({ tpLadder: [[0.10, 1.0]] }).rs, rCh.ds);
pr('TP12 (N7) [REF]', rCh.rs, rCh.ds);
pr('TP14 (N7)', sim({ tpLadder: [[0.14, 1.0]] }).rs, rCh.ds);
pr('PARTIAL 50@10/50@15 (N7)', sim({ tpLadder: [[0.10, 0.5], [0.15, 0.5]] }).rs, rCh.ds);
pr('PARTIAL 50@10/50@15 (W3)', sim({ tpLadder: [[0.10, 0.5], [0.15, 0.5]], tpMode: 'wick', tpFee: 0.0003 }).rs, rCh.ds);
pr('STABLES 30d<0=0.75x (N7)', sim({ stablesScaleNeg: 0.75 }).rs, rCh.ds);
pr('STABLES 30d<0=0.75x (W3)', sim({ stablesScaleNeg: 0.75, tpMode: 'wick', tpFee: 0.0003 }).rs, rCh.ds);
pr('C(.6,.4) qv65 + STBL0.75 (N7)', sim({ minQv: 65e6, stablesScaleNeg: 0.75 }).rs, rCh.ds);
pr('M5 C(.6,.4) qv65 (N7)', sim({ q: 0.15, bufQ: 0.25, minQv: 65e6 }).rs, rCh.ds);
const m5q65Ac = sim({ q: 0.15, bufQ: 0.25, minQv: 65e6, startEq: 1e6, acCoef: 0.7 });
pr('M5 C(.6,.4) qv65 AC $1M', m5q65Ac.rs, rCh.ds);
const m10q65T10 = new Set([...sim({ minQv: 65e6 }).symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pr('M10 C(.6,.4) qv65 EX-T10 (W3)', sim({ minQv: 65e6, tpMode: 'wick', tpFee: 0.0003, dropSyms: m10q65T10 }).rs, rCh.ds);
pr('M10 vwCVD(.6,.4) qv65 (N7)', sim({ minQv: 65e6, useVw: true }).rs, rCh.ds);
pr('M10 vwCVD(.6,.4) qv65 EX-T10 (N7)', sim({ minQv: 65e6, useVw: true, dropSyms: new Set([...sim({ minQv: 65e6, useVw: true }).symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0])) }).rs, rCh.ds);

// === PHASE 151D: `BLIND 2020` ON `qv50 / qv65 / vwCVD / RANK / t-2 LAG` ===
console.log('\n=== PHASE 151D: `BLIND 2020` (`mega_7y/1d`, untouched year!) ===');
const d20 = []; for (let d = Date.UTC(2020, 1, 1); d <= Date.UTC(2020, 11, 31); d += DAY) d20.push(d);
const symsM = [...dayMap.keys()];
for (const [nm, mq, wF, c14, c3, useVw, lag] of [
  ['2020 qv50 C(.6,.4)', 50e6, 1, 0.6, 0.4, false, 1],
  ['2020 qv65 C(.6,.4)', 65e6, 1, 0.6, 0.4, false, 1],
  ['2020 qv80 C(.6,.4)', 80e6, 1, 0.6, 0.4, false, 1],
  ['2020 qv50 vwCVD', 50e6, 1, 0.6, 0.4, true, 1],
  ['2020 qv50 C(.6,.4) t-2', 50e6, 1, 0.6, 0.4, false, 2],
  ['2020 qv65 PURE CVD', 65e6, 0, 1.0, 0.75, false, 1],
]) {
  const slots = [new Map(), new Map()], rs = [];
  for (let di = 0; di < d20.length; di++) {
    const d = d20[di], pool = [];
    for (const sym of symsM) {
      const dm = dayMap.get(sym), fd = fundDay.get(sym), yb = dm.get(d - DAY); if (!yb || yb.qv < 3e6) continue;
      let qv7 = 0, qn = 0, c3s = 0, n3 = 0, c14s = 0, n14 = 0, tb3 = 0, q3 = 0, tb14 = 0, q14 = 0; const cs = [];
      for (let k = 22; k >= 1; k--) { const hd = d - k * DAY, b = dm.get(hd); if (!b) continue; cs.push(b.c); if (k <= 7) { qv7 += b.qv; qn++; } }
      for (let k = 14 + lag; k >= lag; k--) { const hd = d - k * DAY, b = dm.get(hd); if (!b || !(b.qv > 0)) continue; const cv = (2 * b.tbq - b.qv) / b.qv, off = k - lag + 1; if (off <= 3) { c3s += cv; n3++; tb3 += 2 * b.tbq - b.qv; q3 += b.qv; } if (off <= 14) { c14s += cv; n14++; tb14 += 2 * b.tbq - b.qv; q14 += b.qv; } }
      const f1 = fd.get(d - DAY); if (cs.length < 15 || f1 === undefined) continue;
      const qAvg = qv7 / Math.max(1, qn); if (qAvg < mq) continue;
      const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
      const r7 = cs.length >= 8 ? (cs[n - 1] - cs[n - 8]) / Math.max(1e-12, cs[n - 8]) : 0;
      pool.push({ sym, qv7: qAvg, rv20: Math.max(0.03, std(rets)), r7, f1, c3: useVw ? (q3 > 0 ? tb3 / q3 : 0) : c3s / Math.max(1, n3), c14: useVw ? (q14 > 0 ? tb14 / q14 : 0) : c14s / Math.max(1, n14) });
    }
    pool.sort((a, b) => b.qv7 - a.qv7); const top = pool.slice(0, 75), slot = di % 2, prev = slots[slot], nxt = new Map();
    if (top.length >= 10) {
      const zf = zClip(top.map((x) => x.f1)), zc3 = zClip(top.map((x) => x.c3)), zc14 = zClip(top.map((x) => x.c14));
      for (let i = 0; i < top.length; i++) top[i].sc = -(wF * zf[i] - c14 * zc14[i] - c3 * zc3[i]);
      const ranked = [...top].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * 0.10));
      const longs = ranked.filter((x) => x.rv20 <= 0.18 && x.r7 >= -0.35).slice(0, k);
      const shorts = ranked.filter((x) => x.rv20 <= 0.18).slice(-k);
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      if (lS > 0) for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: 0.25 * wt(x) / lS });
      if (sS > 0) for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: 0.25 * wt(x) / sS });
    }
    let to = 0; for (const [k2, v] of nxt) to += Math.abs(v.w - (prev.get(k2)?.w || 0)); for (const [k2, v] of prev) if (!nxt.has(k2)) to += v.w;
    slots[slot] = nxt; let dr = -to * 0.0007;
    for (let s = 0; s < 2; s++) for (const p of slots[s].values()) { const b = dayMap.get(p.sym)?.get(d); if (!b || !(b.o > 0)) continue; let pxR = (b.c - b.o) / b.o; if (p.side === -1 && b.l <= b.o * 0.88) pxR = -0.12; dr += p.w * (p.side * pxR - p.side * (fundDay.get(p.sym)?.get(d) || 0)); }
    rs.push(dr);
  }
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  console.log(`  ${nm.padEnd(24)}: $${e.toFixed(0).padStart(7)} (${((e / 10000 - 1) * 100).toFixed(0)}%) | DD ${dd.toFixed(1)}% | SR ${(std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0).toFixed(2)}`);
}

// === PHASE 151E: `15m vs 60m` EXACT FILL PARITY (`2025-07-01 → 2026-06-30`) ON `C(.60,.40)` ===
console.log('\n=== PHASE 151E: EXACT `15m vs 60m` FILL PARITY (`2025-07 → 2026-06`, real `klines15m`!) ===');
symOhlc.clear();
const P15_B = Date.UTC(2025, 6, 1), P15_E = Date.UTC(2026, 5, 30, 23, 45), N15 = Math.floor((P15_E - P15_B) / M15) + 1;
const m15 = new Map(), h60 = new Map();
const N60 = Math.floor((P15_E - P15_B) / HOUR) + 1;
for (const sub of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m']) {
  const dr = path.join(CACHE, sub);
  for (const f of (await fs.readdir(dr)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
    const sym = f.replace('.json', ''), kl = await readJson(path.join(dr, f)); if (!Array.isArray(kl)) continue;
    let a15 = m15.get(sym), a60 = h60.get(sym);
    if (!a15) { a15 = new Float32Array(N15 * 4); m15.set(sym, a15); a60 = new Float32Array(N60 * 4); h60.set(sym, a60); }
    for (const r of kl) {
      const ts = +r[0], o = +r[1], h = +r[2], l = +r[3], c = +r[4];
      if (!(ts >= P15_B && ts <= P15_E && o > 0 && c > 0)) continue;
      const i15 = Math.floor((ts - P15_B) / M15) * 4; a15[i15] = o; a15[i15 + 1] = h; a15[i15 + 2] = l; a15[i15 + 3] = c;
      const i60 = Math.floor((ts - P15_B) / HOUR) * 4;
      if (a60[i60] === 0) { a60[i60] = o; a60[i60 + 1] = h; a60[i60 + 2] = l; a60[i60 + 3] = c; }
      else { if (h > a60[i60 + 1]) a60[i60 + 1] = h; if (l < a60[i60 + 2]) a60[i60 + 2] = l; a60[i60 + 3] = c; }
    }
  }
}
function simRes(stepMs, ohlcMap, { minQv = 50e6, wF = 1, wC14 = 0.60, wC3 = 0.40, tpMode = 'nextOpen', tpFee = 0.0007 } = {}) {
  const nSlots = 6, slots = Array.from({ length: nSlots }, () => []), cdUntil = new Map(), daily = new Map();
  let eq = 10000, prev = 10000, nTP = 0, nSL = 0, nKill = 0; const fee = 0.0007, stepsPer8h = Math.round(H8 / stepMs);
  const sList = [...ohlcMap.keys()];
  for (let t0 = P15_B, ti = 0; t0 <= P15_E - H8 + stepMs; t0 += H8, ti++) {
    const dm0 = Math.floor(t0 / DAY) * DAY, slot = ti % nSlots, i0 = Math.floor((t0 - P15_B) / stepMs) * 4;
    let cand = [];
    for (const sym of sList) {
      const df = getDF(sym, dm0, 1); if (!df || df.qv7 < minQv) continue;
      if (!(ohlcMap.get(sym)[i0] > 0)) continue;
      const f8p1 = fund8h.get(sym)?.get(t0 - H8) ?? df.f1d / 3;
      const f24Roll = f8p1 + (fund8h.get(sym)?.get(t0 - 2 * H8) ?? df.f1d / 3) + (fund8h.get(sym)?.get(t0 - 3 * H8) ?? df.f1d / 3);
      cand.push({ sym, ...df, f8p1, f24Roll });
    }
    cand.sort((a, b) => b.qv7 - a.qv7); cand = cand.slice(0, 75);
    let fSpread = 0;
    if (cand.length >= 10) {
      const zf8 = zClip(cand.map((x) => x.f8p1)), zf24 = zClip(cand.map((x) => x.f24Roll)), zc3 = zClip(cand.map((x) => x.c3)), zc14 = zClip(cand.map((x) => x.c14));
      for (let i = 0; i < cand.length; i++) cand[i].sc = -(wF * (0.5 * zf8[i] + 0.5 * zf24[i]) - wC14 * zc14[i] - wC3 * zc3[i]);
      const fv = cand.map((x) => x.f24Roll).sort((a, b) => a - b);
      fSpread = mean(fv.slice(-Math.ceil(fv.length * 0.15))) - mean(fv.slice(0, Math.ceil(fv.length * 0.15)));
    }
    const scMult = clamp(fSpread / 0.0012, 0.5, 1.0), byS = new Map(cand.map((x) => [x.sym, x]));
    const prevLive = new Map(); for (const p of slots[slot]) if (!p.closed) prevLive.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, p);
    const nxt = [];
    if (cand.length >= 10) {
      const ranked = [...cand].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * 0.10)), kb = Math.max(k, Math.floor(ranked.length * 0.20));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const ok = (sym, side) => { if ((cdUntil.get(`${side === 1 ? 'L' : 'S'}:${sym}`) || 0) > t0) return false; const x = byS.get(sym); if (!x || x.rv20 > 0.18) return false; if (side === 1 && x.r7 < -0.35) return false; return true; };
      const longs = [], shorts = [];
      for (const ky of prevLive.keys()) { const [sd, sm] = ky.split(':'); const o = byS.get(sm); if (!o || !ok(sm, sd === 'L' ? 1 : -1)) continue; if (sd === 'L' && kL.has(sm)) longs.push(o); if (sd === 'S' && kS.has(sm)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym) && ok(x.sym, 1)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym) && ok(x.sym, -1)) shorts.push(x); }
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      const addP = (x, side, sumW) => {
        const ky = `${side === 1 ? 'L' : 'S'}:${x.sym}`, w = scMult * (0.5 / nSlots) * (wt(x) / sumW);
        const ePx = ohlcMap.get(x.sym)[i0] || 1, pv = prevLive.get(ky); eq -= Math.abs(w - (pv ? pv.w : 0)) * eq * fee;
        nxt.push({ sym: x.sym, side, w, ePx, curPx: ePx, slPx: side === -1 ? ePx * 1.40 : 0, tpPx: side === -1 ? ePx * 0.88 : 0, closed: false, pendTp: false, pendKill: false });
        prevLive.delete(ky);
      };
      if (lS > 0) for (const x of longs) addP(x, 1, lS);
      if (sS > 0) for (const x of shorts) addP(x, -1, sS);
    }
    for (const pv of prevLive.values()) eq -= pv.w * eq * fee;
    slots[slot] = nxt;
    for (let st = 0; st < stepsPer8h; st++) {
      const ts = t0 + st * stepMs, idx = Math.floor((ts - P15_B) / stepMs) * 4, dk = new Date(ts).toISOString().slice(0, 10);
      const isTopH = (ts % HOUR) === 0, sEq = eq; let bPnl = 0;
      for (let s = 0; s < nSlots; s++) for (const p of slots[s]) {
        if (p.closed) continue;
        const a = ohlcMap.get(p.sym), o = a[idx], hiP = a[idx + 1], loP = a[idx + 2], cl = a[idx + 3]; if (!(o > 0)) continue;
        const fPay = isTopH ? (fund1h.get(p.sym)?.get(ts) || 0) : 0, fC = -p.side * p.w * fPay;
        if (p.pendTp || p.pendKill) { bPnl += p.w * p.side * ((o - p.curPx) / p.curPx) - p.w * (p.pendKill ? fee : tpFee) + fC; p.closed = true; if (p.pendKill) { nKill++; cdUntil.set(`L:${p.sym}`, ts + 48 * HOUR); } else nTP++; continue; }
        let hitSL = false, hitTP = false, exPx = cl;
        if (p.side === -1 && hiP >= p.slPx) { hitSL = true; exPx = Math.max(p.slPx, o) * 1.0015; }
        if (!hitSL && p.side === -1) { if (tpMode === 'wick' && loP <= p.tpPx) { hitTP = true; exPx = p.tpPx; } else if (tpMode === 'nextOpen' && cl <= p.tpPx) p.pendTp = true; }
        if (p.side === 1 && (cl - p.ePx) / p.ePx <= -0.25 && (fund8h.get(p.sym)?.get(Math.floor(ts / H8) * H8 - H8) || 0) < -0.005) p.pendKill = true;
        bPnl += (hitSL || hitTP ? p.w * p.side * ((exPx - p.curPx) / p.curPx) - p.w * (hitSL ? fee : tpFee) : p.w * p.side * ((cl - p.curPx) / p.curPx)) + fC;
        if (hitSL || hitTP) { p.closed = true; if (hitSL) { nSL++; cdUntil.set(`S:${p.sym}`, ts + 48 * HOUR); } else nTP++; } else p.curPx = cl;
      }
      eq = Math.max(10, sEq * Math.max(0.01, 1 + bPnl));
      if (new Date(ts + stepMs).getUTCHours() === 0 && new Date(ts + stepMs).getUTCMinutes() === 0) { daily.set(dk, (eq - prev) / prev); prev = eq; }
    }
  }
  const rs = [...daily.values()]; let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= 1 + r; pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  return { e, ret: (e / 10000 - 1) * 100, dd, sr: std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0, nTP, nSL, nKill };
}
for (const [nm, step, mp, mq, tm, tf] of [
  ['15m qv50 C(.6,.4) N7', M15, m15, 50e6, 'nextOpen', 0.0007],
  ['60m qv50 C(.6,.4) N7', HOUR, h60, 50e6, 'nextOpen', 0.0007],
  ['15m qv50 C(.6,.4) W3', M15, m15, 50e6, 'wick', 0.0003],
  ['60m qv50 C(.6,.4) W3', HOUR, h60, 50e6, 'wick', 0.0003],
  ['15m qv65 C(.6,.4) N7', M15, m15, 65e6, 'nextOpen', 0.0007],
  ['60m qv65 C(.6,.4) N7', HOUR, h60, 65e6, 'nextOpen', 0.0007],
  ['15m qv65 C(.6,.4) W3', M15, m15, 65e6, 'wick', 0.0003],
  ['60m qv65 C(.6,.4) W3', HOUR, h60, 65e6, 'wick', 0.0003],
]) {
  const r = simRes(step, mp, { minQv: mq, tpMode: tm, tpFee: tf });
  console.log(`  ${nm.padEnd(26)}: $${r.e.toFixed(0).padStart(7)} (${r.ret.toFixed(0).padStart(3)}%) | DD ${r.dd.toFixed(1)}% | SR ${r.sr.toFixed(2)} | TP=${r.nTP} SL=${r.nSL} KILL=${r.nKill}`);
}
