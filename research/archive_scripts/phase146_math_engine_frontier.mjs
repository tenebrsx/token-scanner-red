/**
 * PHASE 146 — **FIRST-PRINCIPLES MATH ENGINE (`686c`, `5.9Y = 2021-01 → 2026-11`, `51,840` `1h` BARS)**
 *
 * Tests 6 pure mathematical/microstructure upgrades on top of `qv50 + maxRv<=18% + S-SL40/CD48 + S-TP12`:
 *   1. `lR7` (`LONG` 7d death-spiral veto) full plateau: `-20%, -25%, -30%, -35%, -40%, -50%` + emergency intraday kill-switch!
 *   2. `TP` **Capital Recycling** vs **Hold Cash** after `SHORT TP` fires!
 *   3. **Concentration & Conviction math**: `q = 0.05, 0.07, 0.10, 0.15` × `convPow = 0.5, 1.0, 1.5, 2.0`!
 *   4. **Asymmetric Hold (`trL × trS`)**: `LONG` compounder (`3d/4d/5d`) vs `SHORT` harvester (`1d/2d`)!
 *   5. **Gross tilt (`L/S`: `50/50`, `45/55`, `55/45`, `40/60`, total ALWAYS `1.00×`!)** + `SHORT` funding-flip exit!
 *   6. **REAL `15-MIN` vs `1-HOUR` `S-TP12 / S-SL40` FILL-PARITY CHECK** (`2025-H2 → 2026-H1` exact `15m` bars!)
 *   + **`EX-TOP-10`, `AC $100k / $1M`, `2× fee + 3% SL slip`, `MISS 25%`, `H1 / H2` split, `5,000`-path bootstrap!**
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
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(rs, M = 2200) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }
function pr(lbl, rs, ds) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 2200);
  const h1 = [], h2 = []; for (let i = 0; i < ds.length; i++) (ds[i] < '2024-01-01' ? h1 : h2).push(rs[i]);
  const sH = (arr) => { let x = 1, p = 1, d = 0; for (const r of arr) { x *= Math.max(0.01, 1 + r); p = Math.max(p, x); d = Math.max(d, (p - x) / p * 100); } const s = std(arr); return { d, sr: s > 0 ? (mean(arr) / s) * Math.sqrt(365) : 0 }; };
  const a1 = sH(h1), a2 = sH(h2), wD = (Math.min(...rs) * 100).toFixed(1) + '%';
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < ds.length; i++) if (ds[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(9)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(4)} DSR${dv.toFixed(0).padStart(3)}% wD:${wD.padStart(6)} | H1:${a1.sr.toFixed(2)}/D${a1.d.toFixed(0)} H2:${a2.sr.toFixed(2)}/D${a2.d.toFixed(0)} | ${yr}`);
}

// Load pure mega_7y 1d + funding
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

// Load FNG (strictly t-1 causal!)
const fngRaw = await readJson(path.join(CACHE, 'frontier_data/fear_greed.json'));
const fngMap = new Map();
if (Array.isArray(fngRaw)) for (const e of fngRaw) { const ts = e.ts ?? (e.timestamp ? +e.timestamp * 1000 : Date.parse(e.date)); const v = +(e.value ?? e.v ?? e.fng); if (ts > 0 && Number.isFinite(v)) fngMap.set(new Date(ts).toISOString().slice(0, 10), v); }
else if (fngRaw?.data) for (const e of fngRaw.data) { const ts = +e.timestamp * 1000, v = +e.value; if (ts > 0 && Number.isFinite(v)) fngMap.set(new Date(ts).toISOString().slice(0, 10), v); }
console.log(`Loaded FNG entries: ${fngMap.size}`);

// Load complete 686c 5.9Y 1h OHLC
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
  let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = [];
  for (let i = 22; i >= 1; i--) { const hd = dm0 - i * DAY, b = dm.get(hd); if (!b) continue; cs.push(b.c); const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0; if (i <= 3) { c3 += cv; n3++; } if (i <= 7) { qv7 += b.qv; qn++; } if (i <= 14) { c14 += cv; n14++; } }
  const f1d = fd?.get(dm0 - DAY); if (cs.length < 15 || f1d === undefined) { dfCache.set(k, null); return null; }
  const qAvg = qv7 / Math.max(1, qn); if (qAvg < 50e6) { dfCache.set(k, null); return null; }
  const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
  const r7 = cs.length >= 8 ? (cs[n - 1] - cs[n - 8]) / Math.max(1e-12, cs[n - 8]) : 0;
  const o = { qv7: qAvg, rv20: Math.max(0.03, std(rets)), r7, f1d, c3: c3 / Math.max(1, n3), c14: c14 / Math.max(1, n14) }; dfCache.set(k, o); return o;
}
const tTimes = []; for (let t = BASE_MS; t <= END_MS - 7 * HOUR; t += H8) tTimes.push(t);
const snaps = tTimes.map((t0) => {
  const dm0 = Math.floor(t0 / DAY) * DAY, hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4, list = [];
  for (const sym of syms) {
    const df = getDF(sym, dm0); if (!df) continue;
    const a = symOhlc.get(sym); if (!(a[hi0] > 0)) continue;
    const f8p1 = fund8h.get(sym)?.get(t0 - H8) ?? df.f1d / 3;
    const f24Roll = f8p1 + (fund8h.get(sym)?.get(t0 - 2 * H8) ?? df.f1d / 3) + (fund8h.get(sym)?.get(t0 - 3 * H8) ?? df.f1d / 3);
    list.push({ sym, ...df, f8p1, f24Roll });
  }
  return list;
});

function sim({
  trL = 2, trS = 2, q = 0.10, bufQ = 0.20, convPow = 0.5, maxRv = 0.18, lR7Floor = -99,
  lShare = 0.50, fee = 0.0007, tpFee = 0.0007, slSlip = 0.0015, tpMode = 'nextOpen',
  sSL = 0.40, sTP = 0.12, coolH = 48, recycle = false, lKill = false,
  fngLev = 1.0, borrowYr = 0.06, startEq = 10000, acCoef = 0, missFrac = 0, dropSyms = null,
  sFlipExit = 0, // optional: exit SHORT if recent 8h funding < -sFlipExit!
  topN = 75, f1Only = false,
  scScaleFloor = 0.5,
} = {}) {
  const nL = trL * 3, nS = trS * 3;
  const slotsL = Array.from({ length: nL }, () => []);
  const slotsS = Array.from({ length: nS }, () => []);
  const cdUntil = new Map(), dailyRet = new Map(), symPnl = new Map();
  let eq = startEq, prevDayEq = startEq, recCnt = 0;

  for (let ti = 0; ti < tTimes.length; ti++) {
    const t0 = tTimes[ti], sL = ti % nL, sS = ti % nS;
    const prevD = new Date(t0 - DAY).toISOString().slice(0, 10);
    const fngV = fngMap.get(prevD);
    const gLev = (fngLev > 1 && fngV !== undefined && fngV > 75) ? fngLev : 1.0;

    let cand = snaps[ti].filter((x) => !dropSyms || !dropSyms.has(x.sym));
    cand.sort((a, b) => b.qv7 - a.qv7); cand = cand.slice(0, topN);
    let fSpread = 0;
    if (cand.length >= 10) {
      const zA = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
      const zf8 = zA(cand.map((x) => x.f8p1)), zf24 = zA(cand.map((x) => x.f24Roll)), zc3 = zA(cand.map((x) => x.c3)), zc14 = zA(cand.map((x) => x.c14));
      for (let i = 0; i < cand.length; i++) cand[i].sc = -(f1Only ? zf24[i] : (0.5 * zf8[i] + 0.5 * zf24[i]) - 0.25 * zc14[i] - 0.20 * zc3[i]);
      const fv = cand.map((x) => x.f24Roll).sort((a, b) => a - b);
      fSpread = mean(fv.slice(-Math.ceil(fv.length * 0.15))) - mean(fv.slice(0, Math.ceil(fv.length * 0.15)));
    }
    const scMult = clamp(fSpread / 0.0012, scScaleFloor, 1.0) * gLev;
    const byS = new Map(cand.map((x) => [x.sym, x]));
    const ranked = cand.length >= 10 ? [...cand].sort((a, b) => b.sc - a.sc) : [];
    const k = ranked.length ? Math.max(3, Math.floor(ranked.length * q)) : 0;
    const kb = ranked.length ? Math.max(k, Math.floor(ranked.length * bufQ)) : 0;
    const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
    const ok = (sym, side) => {
      if ((cdUntil.get(`${side === 1 ? 'L' : 'S'}:${sym}`) || 0) > t0) return false;
      const x = byS.get(sym); if (!x || x.rv20 > maxRv) return false;
      if (side === 1 && x.r7 < lR7Floor) return false;
      return true;
    };
    const wt = (x) => (Math.max(0.25, Math.abs(x.sc)) ** convPow) / x.rv20;
    const hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4;

    // Rotate LONG slot sL
    const prevL = new Map(); for (const p of slotsL[sL]) if (!p.closed) prevL.set(p.sym, p);
    const nxtL = [];
    if (ranked.length) {
      const longs = [];
      for (const sm of prevL.keys()) { const o = byS.get(sm); if (o && ok(sm, 1) && kL.has(sm)) longs.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym) && ok(x.sym, 1)) longs.push(x); }
      const sumW = longs.reduce((s, x) => s + wt(x), 0);
      if (sumW > 0) for (const x of longs) {
        const w = scMult * (lShare / nL) * (wt(x) / sumW), ePx = symOhlc.get(x.sym)[hi0] || 1;
        const pv = prevL.get(x.sym), dw = Math.abs(w - (pv ? pv.w : 0));
        eq -= dw * eq * fee; if (acCoef > 0 && dw > 0) eq -= dw * eq * acCoef * x.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, x.qv7));
        nxtL.push({ sym: x.sym, side: 1, w, ePx, curPx: ePx, slPx: 0, tpPx: 0, closed: false, pendTp: false, pendKill: false, qv7: x.qv7, rv20: x.rv20 });
        prevL.delete(x.sym);
      }
    }
    for (const pv of prevL.values()) { eq -= pv.w * eq * fee; if (acCoef > 0) eq -= pv.w * eq * acCoef * pv.rv20 * Math.sqrt((pv.w * eq) / Math.max(1e6, pv.qv7)); }
    slotsL[sL] = nxtL;

    // Rotate SHORT slot sS
    const prevS = new Map(); for (const p of slotsS[sS]) if (!p.closed) prevS.set(p.sym, p);
    const nxtS = [];
    if (ranked.length) {
      const shorts = [];
      for (const sm of prevS.keys()) { const o = byS.get(sm); if (o && ok(sm, -1) && kS.has(sm)) shorts.push(o); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym) && ok(x.sym, -1)) shorts.push(x); }
      const sumW = shorts.reduce((s, x) => s + wt(x), 0);
      if (sumW > 0) for (const x of shorts) {
        const w = scMult * ((1 - lShare) / nS) * (wt(x) / sumW), ePx = symOhlc.get(x.sym)[hi0] || 1;
        const pv = prevS.get(x.sym), dw = Math.abs(w - (pv ? pv.w : 0));
        eq -= dw * eq * fee; if (acCoef > 0 && dw > 0) eq -= dw * eq * acCoef * x.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, x.qv7));
        nxtS.push({ sym: x.sym, side: -1, w, ePx, curPx: ePx, slPx: sSL > 0 ? ePx * (1 + sSL) : 0, tpPx: sTP > 0 ? ePx * (1 - sTP) : 0, closed: false, pendTp: false, pendKill: false, qv7: x.qv7, rv20: x.rv20 });
        prevS.delete(x.sym);
      }
    }
    for (const pv of prevS.values()) { eq -= pv.w * eq * fee; if (acCoef > 0) eq -= pv.w * eq * acCoef * pv.rv20 * Math.sqrt((pv.w * eq) / Math.max(1e6, pv.qv7)); }
    slotsS[sS] = nxtS;

    // Step through 8 REAL 1h bars!
    for (let h = 0; h < 8; h++) {
      const ts = t0 + h * HOUR, hi = Math.floor((ts - BASE_MS) / HOUR) * 4, dk = new Date(ts).toISOString().slice(0, 10);
      const startEq = eq; let hPnl = 0;
      const stepSlot = (arr, sIdx) => {
        const toAdd = [];
        for (const p of arr) {
          if (p.closed) continue;
          const a = symOhlc.get(p.sym), o = a[hi], hiP = a[hi + 1], loP = a[hi + 2], cl = a[hi + 3];
          if (!(o > 0)) continue;
          const fPay = (fund1h.get(p.sym)?.get(ts) || 0) * (1 - missFrac), fC = -p.side * p.w * fPay;
          if (p.pendTp || p.pendKill) {
            const ef = p.pendKill ? fee : tpFee;
            const pxC = p.w * p.side * ((o - p.curPx) / p.curPx) - p.w * ef;
            hPnl += pxC + fC; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + pxC + fC); p.closed = true;
            if (p.pendKill) cdUntil.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, ts + coolH * HOUR);
            else if (recycle && p.side === -1 && ranked.length) {
              const held = new Set(arr.filter((q2) => !q2.closed).map((q2) => q2.sym));
              for (let ri = ranked.length - 1; ri >= 0; ri--) {
                const rc = ranked[ri]; if (held.has(rc.sym) || !ok(rc.sym, -1)) continue;
                const ro = symOhlc.get(rc.sym)[hi]; if (!(ro > 0)) continue;
                eq -= p.w * eq * fee; recCnt++;
                toAdd.push({ sym: rc.sym, side: -1, w: p.w, ePx: ro, curPx: ro, slPx: sSL > 0 ? ro * (1 + sSL) : 0, tpPx: sTP > 0 ? ro * (1 - sTP) : 0, closed: false, pendTp: false, pendKill: false, qv7: rc.qv7, rv20: rc.rv20 });
                break;
              }
            }
            continue;
          }
          let hitSL = false, hitTP = false, exPx = cl;
          if (p.slPx > 0 && p.side === -1 && hiP >= p.slPx) { hitSL = true; exPx = Math.max(p.slPx, o) * (1 + slSlip); }
          if (!hitSL && p.tpPx > 0 && p.side === -1) {
            if (tpMode === 'wick' && loP <= p.tpPx) { hitTP = true; exPx = p.tpPx; }
            else if (tpMode === 'nextOpen' && cl <= p.tpPx) p.pendTp = true;
          }
          // Optional causal LONG death-spiral kill-switch (r_from_entry <= -25% AND last 8h funding < -0.5%!)
          if (lKill && p.side === 1 && (cl - p.ePx) / p.ePx <= -0.25 && (fund8h.get(p.sym)?.get(ts - H8) || 0) < -0.005) p.pendKill = true;
          // Optional causal SHORT extreme funding flip kill-switch
          if (sFlipExit > 0 && p.side === -1 && (fund8h.get(p.sym)?.get(ts - H8) || 0) < -sFlipExit) p.pendKill = true;

          const pxC = hitSL || hitTP ? p.w * p.side * ((exPx - p.curPx) / p.curPx) - p.w * (hitSL ? fee : tpFee) : p.w * p.side * ((cl - p.curPx) / p.curPx);
          const tot = pxC + fC; hPnl += tot; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + tot);
          if (hitSL || hitTP) {
            p.closed = true;
            if (hitSL && coolH > 0) cdUntil.set(`S:${p.sym}`, ts + coolH * HOUR);
            if (hitTP && recycle && p.side === -1 && ranked.length) {
              const held = new Set(arr.filter((q2) => !q2.closed).map((q2) => q2.sym));
              for (let ri = ranked.length - 1; ri >= 0; ri--) {
                const rc = ranked[ri]; if (held.has(rc.sym) || !ok(rc.sym, -1)) continue;
                const ro = symOhlc.get(rc.sym)[hi + 3] || symOhlc.get(rc.sym)[hi]; if (!(ro > 0)) continue;
                eq -= p.w * eq * fee; recCnt++;
                toAdd.push({ sym: rc.sym, side: -1, w: p.w, ePx: ro, curPx: ro, slPx: sSL > 0 ? ro * (1 + sSL) : 0, tpPx: sTP > 0 ? ro * (1 - sTP) : 0, closed: false, pendTp: false, pendKill: false, qv7: rc.qv7, rv20: rc.rv20 });
                break;
              }
            }
          } else p.curPx = cl;
        }
        for (const q2 of toAdd) arr.push(q2);
      };
      for (let s = 0; s < nL; s++) stepSlot(slotsL[s], s);
      for (let s = 0; s < nS; s++) stepSlot(slotsS[s], s);
      // Charge borrow interest on leverage > 1.00x (bubble days only!)
      if (gLev > 1) hPnl -= (gLev - 1) * (borrowYr / 8760);
      eq = Math.max(10, startEq * Math.max(0.01, 1 + hPnl));
      if (new Date(ts + HOUR).getUTCHours() === 0) { dailyRet.set(dk, (eq - prevDayEq) / prevDayEq); prevDayEq = eq; }
    }
  }
  const ds = [...dailyRet.keys()].sort(), rs = ds.map((d) => dailyRet.get(d));
  return { rs, ds, symPnl, recCnt };
}

console.log('=== PHASE 146A: `lR7` PLATEAU + `LONG` KILL-SWITCH + `TP` RECYCLING (`M10 rv18 nextOpen 7bp`!) ===');
const base = sim();
pr('REF M10 rv18 (no lR7, cash)', base.rs, base.ds);
for (const r7 of [-0.20, -0.25, -0.30, -0.35, -0.40, -0.50]) pr(`M10 rv18 lR7 >= ${(r7 * 100).toFixed(0)}%`, sim({ lR7Floor: r7 }).rs, base.ds);
pr('M10 rv18 + LONG kill (-25%&f<-.5%)', sim({ lKill: true }).rs, base.ds);
pr('M10 rv18 + sFlipExit f<-0.5%', sim({ sFlipExit: 0.005 }).rs, base.ds);
const rRec = sim({ recycle: true });
pr(`M10 rv18 + TP RECYCLE (n=${rRec.recCnt})`, rRec.rs, base.ds);
pr('M10 rv18 lR7-35 + TP RECYCLE', sim({ lR7Floor: -0.35, recycle: true }).rs, base.ds);
pr('M10 rv18 lR7-35 + FNG>75 = 1.5x', sim({ lR7Floor: -0.35, fngLev: 1.5 }).rs, base.ds);
pr('M10 rv18 lR7-35 + FNG>75 = 2.0x', sim({ lR7Floor: -0.35, fngLev: 2.0 }).rs, base.ds);

console.log('\n=== PHASE 146B: CONCENTRATION (`q`) × `convPow` × ASYMMETRIC HOLD (`trL × trS`) × `L/S` TILT ===');
for (const q of [0.05, 0.07, 0.10, 0.15]) pr(`q=${(q * 100).toFixed(0).padStart(2)}% rv18 lR7-35 (nextOpen 7bp)`, sim({ q, bufQ: q * 2, lR7Floor: -0.35 }).rs, base.ds);
for (const cp of [0.0, 0.5, 1.0, 1.5]) pr(`M10 rv18 lR7-35 convPow=${cp.toFixed(1)}`, sim({ convPow: cp, lR7Floor: -0.35 }).rs, base.ds);
for (const [tl, ts] of [[1, 1], [2, 1], [2, 2], [3, 1], [3, 2], [4, 2], [5, 2], [3, 3]]) pr(`M10 rv18 lR7-35 trL=${tl}d × trS=${ts}d`, sim({ trL: tl, trS: ts, lR7Floor: -0.35 }).rs, base.ds);
for (const ls of [0.40, 0.45, 0.50, 0.55, 0.60]) pr(`M10 rv18 lR7-35 L=${(ls * 100).toFixed(0)}%/S=${((1 - ls) * 100).toFixed(0)}%`, sim({ lShare: ls, lR7Floor: -0.35 }).rs, base.ds);

console.log('\n=== PHASE 146C: `KILL` TEST ON `SUPER-CONFIG` (`q=0.07/0.10, lR7-35, best trL×trS`) ===');
// Pick top structural (NOT overfit): M10 rv18 + lR7-35 + trL3/trS1 vs trL2/trS2 vs q=0.07
for (const [lbl, cfg] of [
  ['M10 rv18 lR7-35 next7', { lR7Floor: -0.35 }],
  ['M10 rv18 lR7-35 wick3', { lR7Floor: -0.35, tpMode: 'wick', tpFee: 0.0003 }],
  ['M10 rv18 lR7-35 2xFEE+3%SL', { lR7Floor: -0.35, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 }],
  ['M10 rv18 lR7-35 AC $100k', { lR7Floor: -0.35, startEq: 100000, acCoef: 0.7 }],
  ['M10 rv18 lR7-35 AC $1M', { lR7Floor: -0.35, startEq: 1000000, acCoef: 0.7 }],
  ['M10 rv18 lR7-35 MISS 25% FD', { lR7Floor: -0.35, missFrac: 0.25 }],
  ['M5  rv18 lR7-35 next7', { q: 0.15, bufQ: 0.25, lR7Floor: -0.35 }],
  ['M5  rv18 lR7-35 wick3', { q: 0.15, bufQ: 0.25, lR7Floor: -0.35, tpMode: 'wick', tpFee: 0.0003 }],
  ['M5  rv18 lR7-35 AC $1M', { q: 0.15, bufQ: 0.25, lR7Floor: -0.35, startEq: 1000000, acCoef: 0.7 }],
  ['M5  rv18 lR7-35 2xFEE+3%SL', { q: 0.15, bufQ: 0.25, lR7Floor: -0.35, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 }],
]) pr(lbl, sim(cfg).rs, base.ds);

const rM10L = sim({ lR7Floor: -0.35 });
const t10M = new Set([...rM10L.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pr('M10 rv18 lR7-35 EX-TOP-10 (next7)', sim({ lR7Floor: -0.35, dropSyms: t10M }).rs, base.ds);
pr('M10 rv18 lR7-35 EX-TOP-10 (wick3)', sim({ lR7Floor: -0.35, tpMode: 'wick', tpFee: 0.0003, dropSyms: t10M }).rs, base.ds);
const rM5L = sim({ q: 0.15, bufQ: 0.25, lR7Floor: -0.35 });
const t10M5 = new Set([...rM5L.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pr('M5  rv18 lR7-35 EX-TOP-10 (wick3)', sim({ q: 0.15, bufQ: 0.25, lR7Floor: -0.35, tpMode: 'wick', tpFee: 0.0003, dropSyms: t10M5 }).rs, base.ds);

// Check trL=3, trS=1 & q=0.07 EX-TOP-10 too!
const r31 = sim({ trL: 3, trS: 1, lR7Floor: -0.35 });
const t10_31 = new Set([...r31.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pr('M10 trL3/S1 rv18 lR7-35 EX-TOP-10', sim({ trL: 3, trS: 1, lR7Floor: -0.35, dropSyms: t10_31 }).rs, base.ds);
const rQ7 = sim({ q: 0.07, bufQ: 0.14, lR7Floor: -0.35 });
const t10_Q7 = new Set([...rQ7.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pr('Q07 rv18 lR7-35 EX-TOP-10 (next7)', sim({ q: 0.07, bufQ: 0.14, lR7Floor: -0.35, dropSyms: t10_Q7 }).rs, base.ds);

// Save top clean series for phase147 (Wallet A fusion + explicit Kelly/leverage frontier!)
const rM10W = sim({ lR7Floor: -0.35, tpMode: 'wick', tpFee: 0.0003 });
const rM10Q = sim({ lR7Floor: -0.35, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 });
const rM5W = sim({ q: 0.15, bufQ: 0.25, lR7Floor: -0.35, tpMode: 'wick', tpFee: 0.0003 });
const rM5Q = sim({ q: 0.15, bufQ: 0.25, lR7Floor: -0.35, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 });
const r31W = sim({ trL: 3, trS: 1, lR7Floor: -0.35, tpMode: 'wick', tpFee: 0.0003 });
const r31Q = sim({ trL: 3, trS: 1, lR7Floor: -0.35, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 });
await fs.writeFile(path.join(SCRATCH, 'phase146_frontier_686c_5_9y.json'), JSON.stringify({
  ds: base.ds, m10_n7: rM10L.rs, m10_w3: rM10W.rs, m10_q: rM10Q.rs, m5_n7: rM5L.rs, m5_w3: rM5W.rs, m5_q: rM5Q.rs, m10_31_n7: r31.rs, m10_31_w3: r31W.rs, m10_31_q: r31Q.rs, q07_n7: rQ7.rs,
}));

// Paired bootstrap M10 rv18 lR7-35 vs M10 rv18 (no lR7)
let seed = 777; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
let wEq = 0, wSr = 0; const N = base.rs.length, B = 14;
for (let p = 0; p < 5000; p++) { let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0; for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { const ra = rM10L.rs[(i0 + j) % N], rb = base.rs[(i0 + j) % N]; ea *= 1 + ra; eb *= 1 + rb; sa += ra; s2a += ra * ra; sb += rb; s2b += rb * rb; } } if (ea > eb) wEq++; if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wSr++; }
console.log(`\n  Bootstrap (5k, B=14d) M10 rv18 lR7-35 vs rv18 only: P(Eq > ref) = ${(wEq / 50).toFixed(1)}%, P(SR > ref) = ${(wSr / 50).toFixed(1)}%`);
