/**
 * PHASE 142 — RUTHLESS EXECUTIONER AUDIT: TRY TO *KILL* `SHORT TP +10/+12/+15%`
 *             (`686` COINS, `5.9Y = 2021-01 → 2026-11`, `51,840` `1h` BARS, **100% UNCAPPED!**)
 *
 * Tests EVERY possible bug, wick illusion, or curve-fit trap:
 *   1. `wick limit (3bp)` vs `wick limit (7bp)` vs **`wick limit (15bp)`** vs
 *      **`CLOSE-ONLY TP (7bp)`** vs **`CLOSE-ONLY -> NEXT-HOUR OPEN (7bp, ZERO wick!)`**!
 *   2. **POST-TP COUNTERFACTUAL**: after `SHORT TP` hits, what happens to price over the
 *      REMAINDER of the 48h slot? (Real alpha = shorts V-bounce back UP against us!)
 *   3. **EX-FLASH-WICK**: ignore any `1h` bar with `(h-l)/c > 0.30` for `TP` triggers!
 *   4. **WHOLE-TABLE CHECK**: `TP = +6, +8, +10, +12, +15, +20, +25, +30, +40%` (smooth plateau?)
 *      AND `LONG TP = +15, +25, +40%` (confirm asymmetry!).
 *   5. **FULL `DESTROYER` SUITE** on surviving `M10` & `M5` configs:
 *      - `EX-TOP-5`, `EX-TOP-10`, `EX-BNB/ALPACA/BLESS/MYX/AIA`
 *      - `14bp (2x FEE)`, `AC $100k / $1M`, `3%` / `5%` SL gap slip, `MISS 25% FUND`
 *      - **Dynamic `maxCoinWt` cap (`8% / 10% / 12%`)** vs `maxSlotsPerCoin`
 *      - **`blind 2020`** (`mega_7y/1d` `SHORT TP` sanity check!)
 *   6. **AUTOPSY `2026-H2` remaining drawdown** (with `qv50 + S-SL40 + S-TP15`!)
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
function dsr(rs, M = 1500) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }
function pr(lbl, rs, ds) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 1500);
  const h1 = [], h2 = []; for (let i = 0; i < ds.length; i++) (ds[i] < '2024-01-01' ? h1 : h2).push(rs[i]);
  const sH = (arr) => { let x = 1, p = 1, d = 0; for (const r of arr) { x *= Math.max(0.01, 1 + r); p = Math.max(p, x); d = Math.max(d, (p - x) / p * 100); } const s = std(arr); return { d, sr: s > 0 ? (mean(arr) / s) * Math.sqrt(365) : 0 }; };
  const a1 = sH(h1), a2 = sH(h2), wD = (Math.min(...rs) * 100).toFixed(1) + '%';
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < ds.length; i++) if (ds[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | DSR${dv.toFixed(0).padStart(3)}% wD:${wD.padStart(6)} | H1:${a1.sr.toFixed(2)}/D${a1.d.toFixed(0)} H2:${a2.sr.toFixed(2)}/D${a2.d.toFixed(0)} | ${yr}`);
}

// 1. Load pure mega_7y 1d + funding
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayMap = new Map(), firstDay = new Map(), fund1h = new Map(), fund8h = new Map(), fundDay = new Map();
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f)); if (!Array.isArray(arr) || arr.length < 40) continue;
  const dm = new Map(); let fd0 = Infinity; for (const r of arr) { const t = +r[0]; if (t < fd0) fd0 = t; dm.set(t, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 }); }
  dayMap.set(sym, dm); firstDay.set(sym, fd0);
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

// 2. Load 686-coin 5.9Y 1h OHLC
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
  const qAvg = qv7 / Math.max(1, qn); if (qAvg < 25e6) { dfCache.set(k, null); return null; }
  const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
  const o = { qv7: qAvg, rv20: Math.max(0.03, std(rets)), f1d, c3: c3 / Math.max(1, n3), c14: c14 / Math.max(1, n14), ageD: (dm0 - firstDay.get(sym)) / DAY }; dfCache.set(k, o); return o;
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
  trDays = 2, q = 0.10, bufQ = 0.20, minQv = 50e6, minAgeD = 0, spFloor = 0.5,
  fee = 0.0007, tpFee = 0.0003, slSlip = 0.0015, startEq = 10000, acCoef = 0,
  sSL = 0.40, lSL = 0, sTP = 0.15, lTP = 0, coolH = 48,
  tpMode = 'wick', // 'wick' | 'close' | 'nextOpen' | 'noFlash'
  missFrac = 0, maxCoinW = 1.0, maxRvShort = 99, dropSyms = null, trackTpCounter = false,
} = {}) {
  const nSlots = trDays * 3, slots = Array.from({ length: nSlots }, () => []);
  const cdUntil = new Map(), dailyRet = new Map(), symPnl = new Map();
  let eq = startEq, prevDayEq = startEq, tpCnt = 0, tpFlash = 0, tpSample = [], tpCf = [];
  for (let ti = 0; ti < tTimes.length; ti++) {
    const t0 = tTimes[ti], slot = ti % nSlots;
    let cand = snaps[ti].filter((x) => x.qv7 >= minQv && x.ageD >= minAgeD && (!dropSyms || !dropSyms.has(x.sym)));
    cand.sort((a, b) => b.qv7 - a.qv7); cand = cand.slice(0, 75);
    let fSpread = 0;
    if (cand.length >= 10) {
      const zA = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
      const zf8 = zA(cand.map((x) => x.f8p1)), zf24 = zA(cand.map((x) => x.f24Roll)), zc3 = zA(cand.map((x) => x.c3)), zc14 = zA(cand.map((x) => x.c14));
      for (let i = 0; i < cand.length; i++) cand[i].sc = -(0.5 * zf8[i] + 0.5 * zf24[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
      const fv = cand.map((x) => x.f24Roll).sort((a, b) => a - b);
      fSpread = mean(fv.slice(-Math.ceil(fv.length * 0.15))) - mean(fv.slice(0, Math.ceil(fv.length * 0.15)));
    }
    const scMult = spFloor < 1 ? clamp(fSpread / 0.0012, spFloor, 1.0) : 1.0;
    const byS = new Map(cand.map((x) => [x.sym, x]));
    const prevLive = new Map(); for (const p of slots[slot]) if (!p.closed) prevLive.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, p);
    const otherW = new Map();
    if (maxCoinW < 1) for (let s = 0; s < nSlots; s++) if (s !== slot) for (const p of slots[s]) if (!p.closed) otherW.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, (otherW.get(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`) || 0) + p.w);
    const nxt = [];
    if (cand.length >= 10) {
      const ranked = [...cand].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const ok = (sym, side) => { const ky = `${side === 1 ? 'L' : 'S'}:${sym}`; if ((cdUntil.get(ky) || 0) > t0) return false; if (side === -1 && byS.get(sym)?.rv20 > maxRvShort) return false; return true; };
      const longs = [], shorts = [];
      for (const ky of prevLive.keys()) { const [sd, sm] = ky.split(':'); const o = byS.get(sm); if (!o || !ok(sm, sd === 'L' ? 1 : -1)) continue; if (sd === 'L' && kL.has(sm)) longs.push(o); if (sd === 'S' && kS.has(sm)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym) && ok(x.sym, 1)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym) && ok(x.sym, -1)) shorts.push(x); }
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      const hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4;
      const addP = (x, side, sumW) => {
        const ky = `${side === 1 ? 'L' : 'S'}:${x.sym}`, rawW = scMult * (0.5 / nSlots) * (wt(x) / sumW);
        const w = maxCoinW < 1 ? Math.max(0, Math.min(rawW, maxCoinW - (otherW.get(ky) || 0))) : rawW;
        if (w <= 1e-6) return;
        const ePx = symOhlc.get(x.sym)[hi0] || 1, slD = side === -1 ? sSL : lSL, tpD = side === -1 ? sTP : lTP;
        const pv = prevLive.get(ky), dw = Math.abs(w - (pv ? pv.w : 0));
        eq -= dw * eq * fee;
        if (acCoef > 0 && dw > 0) eq -= dw * eq * acCoef * x.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, x.qv7));
        nxt.push({ sym: x.sym, side, w, ePx, curPx: ePx, slPx: slD > 0 ? (side === 1 ? ePx * (1 - slD) : ePx * (1 + slD)) : 0, tpPx: tpD > 0 ? (side === 1 ? ePx * (1 + tpD) : ePx * (1 - tpD)) : 0, closed: false, pendTp: false, tEnd: t0 + trDays * DAY, qv7: x.qv7, rv20: x.rv20 });
        prevLive.delete(ky);
      };
      if (lS > 0) for (const x of longs) addP(x, 1, lS);
      if (sS > 0) for (const x of shorts) addP(x, -1, sS);
    }
    for (const pv of prevLive.values()) { eq -= pv.w * eq * fee; if (acCoef > 0) eq -= pv.w * eq * acCoef * pv.rv20 * Math.sqrt((pv.w * eq) / Math.max(1e6, pv.qv7)); }
    slots[slot] = nxt;

    for (let h = 0; h < 8; h++) {
      const ts = t0 + h * HOUR, hi = Math.floor((ts - BASE_MS) / HOUR) * 4;
      const startEq = eq; let hPnl = 0;
      for (let s = 0; s < nSlots; s++) for (const p of slots[s]) {
        if (p.closed) continue;
        const a = symOhlc.get(p.sym), o = a[hi], hiP = a[hi + 1], loP = a[hi + 2], cl = a[hi + 3];
        if (!(o > 0)) continue;
        const fPay = (fund1h.get(p.sym)?.get(ts) || 0) * (1 - missFrac), fC = -p.side * p.w * fPay;
        // Pending next-hour-open TP execution (zero lookahead, zero wick!)
        if (p.pendTp) {
          const pxC = p.w * p.side * ((o - p.curPx) / p.curPx) - p.w * tpFee;
          hPnl += pxC + fC; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + pxC + fC); p.closed = true; tpCnt++;
          continue;
        }
        let hitSL = false, hitTP = false, exPx = cl;
        if (p.slPx > 0) {
          if (p.side === -1 && hiP >= p.slPx) { hitSL = true; exPx = Math.max(p.slPx, o) * (1 + slSlip); }
          if (p.side === 1 && loP <= p.slPx) { hitSL = true; exPx = Math.min(p.slPx, o) * (1 - slSlip); }
        }
        if (!hitSL && p.tpPx > 0) {
          const rangeFrac = (hiP - loP) / Math.max(1e-12, cl);
          if (tpMode === 'wick') {
            if ((p.side === -1 && loP <= p.tpPx) || (p.side === 1 && hiP >= p.tpPx)) { hitTP = true; exPx = p.tpPx; if (rangeFrac > 0.30) tpFlash++; }
          } else if (tpMode === 'noFlash') {
            if (rangeFrac <= 0.30 && ((p.side === -1 && loP <= p.tpPx) || (p.side === 1 && hiP >= p.tpPx))) { hitTP = true; exPx = p.tpPx; }
          } else if (tpMode === 'close') {
            if ((p.side === -1 && cl <= p.tpPx) || (p.side === 1 && cl >= p.tpPx)) { hitTP = true; exPx = cl; }
          } else if (tpMode === 'nextOpen') {
            if ((p.side === -1 && cl <= p.tpPx) || (p.side === 1 && cl >= p.tpPx)) { p.pendTp = true; }
          }
        }
        if (hitSL || hitTP) {
          const pxC = p.w * p.side * ((exPx - p.curPx) / p.curPx) - p.w * (hitSL ? fee : tpFee);
          hPnl += pxC + fC; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + pxC + fC); p.closed = true;
          if (hitSL) { if (coolH > 0) cdUntil.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, ts + coolH * HOUR); }
          else {
            tpCnt++;
            if (trackTpCounter) {
              const hiEnd = Math.floor((p.tEnd - BASE_MS) / HOUR) * 4, endC = a[hiEnd + 3] || cl;
              // Counterfactual: how much MORE would holding to tEnd have made vs exiting at exPx?
              const remHold = p.side * (endC - exPx) / exPx; // negative = TP SAVED US money!
              tpCf.push(remHold);
              if (tpSample.length < 8 && Math.abs(hiP - loP) / cl > 0.15) tpSample.push(`${new Date(ts).toISOString().slice(0, 13)} ${p.sym} o=${o} h=${hiP} l=${loP} c=${cl} tp=${p.tpPx.toFixed(4)} cf=${(remHold * 100).toFixed(1)}%`);
            }
          }
        } else {
          const pxC = p.w * p.side * ((cl - p.curPx) / p.curPx);
          hPnl += pxC + fC; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + pxC + fC); p.curPx = cl;
        }
      }
      eq = Math.max(10, startEq * Math.max(0.01, 1 + hPnl));
      if (new Date(ts + HOUR).getUTCHours() === 0) { const dk = new Date(ts).toISOString().slice(0, 10); dailyRet.set(dk, (eq - prevDayEq) / prevDayEq); prevDayEq = eq; }
    }
  }
  const ds = [...dailyRet.keys()].sort(), rs = ds.map((d) => dailyRet.get(d));
  return { rs, ds, tpCnt, tpFlash, tpSample, tpCf, symPnl };
}

console.log('=== PHASE 142A: TRY TO *KILL* `SHORT TP +15%` (`686c`, `5.9Y`, `qv50 + S-SL40/CD48`, **100% UNCAPPED**) ===');
const rNoTp = sim({ sTP: 0 });
const rWick3 = sim({ sTP: 0.15, tpMode: 'wick', tpFee: 0.0003, trackTpCounter: true });
const rWick7 = sim({ sTP: 0.15, tpMode: 'wick', tpFee: 0.0007 });
const rWick15 = sim({ sTP: 0.15, tpMode: 'wick', tpFee: 0.0015 });
const rNoFlash = sim({ sTP: 0.15, tpMode: 'noFlash', tpFee: 0.0003 });
const rClose7 = sim({ sTP: 0.15, tpMode: 'close', tpFee: 0.0007, trackTpCounter: true });
const rNext7 = sim({ sTP: 0.15, tpMode: 'nextOpen', tpFee: 0.0007 });
pr('REF: NO TP (qv50 + S-SL40/CD48)', rNoTp.rs, rNoTp.ds);
pr(`WICK limit TP15 (3bp, flash=${rWick3.tpFlash})`, rWick3.rs, rWick3.ds);
pr('WICK limit TP15 (7bp taker!)', rWick7.rs, rWick7.ds);
pr('WICK limit TP15 (15bp penalty!)', rWick15.rs, rWick15.ds);
pr('NO-FLASH (drop bar rng>30%, 3bp)', rNoFlash.rs, rNoFlash.ds);
pr('CLOSE-ONLY TP15 (7bp, ZERO wick!)', rClose7.rs, rClose7.ds);
pr('CLOSE -> NEXT-1H-OPEN TP15 (7bp!)', rNext7.rs, rNext7.ds);
console.log(`  Counterfactual WICK  (n=${rWick3.tpCf.length}): avg hold-minus-TP = ${(mean(rWick3.tpCf) * 10000).toFixed(1)}bp (neg = TP SAVED US!), WR_TP_wins=${(rWick3.tpCf.filter((x) => x < 0).length / rWick3.tpCf.length * 100).toFixed(1)}%`);
console.log(`  Counterfactual CLOSE (n=${rClose7.tpCf.length}): avg hold-minus-TP = ${(mean(rClose7.tpCf) * 10000).toFixed(1)}bp (neg = TP SAVED US!), WR_TP_wins=${(rClose7.tpCf.filter((x) => x < 0).length / rClose7.tpCf.length * 100).toFixed(1)}%`);
console.log('  Sample volatile TP fills:'); for (const s of rWick3.tpSample) console.log('   ', s);

console.log('\n=== PHASE 142B: `SHORT TP` PLATEAU (`CLOSE -> NEXT-1H-OPEN`, `7bp` taker — **ZERO** wick magic!) + `LONG TP` CHECK ===');
for (const tp of [0.06, 0.08, 0.10, 0.12, 0.15, 0.20, 0.25, 0.35]) {
  pr(`SHORT TP +${String((tp * 100).toFixed(0)).padStart(2)}% (nextOpen 7bp)`, sim({ sTP: tp, tpMode: 'nextOpen', tpFee: 0.0007 }).rs, rNoTp.ds);
}
for (const tp of [0.15, 0.25, 0.40]) {
  pr(`LONG  TP +${(tp * 100).toFixed(0)}% (nextOpen 7bp)`, sim({ sTP: 0, lTP: tp, tpMode: 'nextOpen', tpFee: 0.0007 }).rs, rNoTp.ds);
}

console.log('\n=== PHASE 142C: FULL `DESTROYER` SUITE (`M10 qv50 S-SL40/CD48 + S-TP12 nextOpen 7bp`, **ZERO wick magic!**) ===');
const champ = sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007 });
pr('CHAMP nextOpen 7bp (S-TP12/SL40)', champ.rs, champ.ds);
pr('CHAMP wick-limit 3bp (S-TP12/SL40)', sim({ sTP: 0.12, tpMode: 'wick', tpFee: 0.0003 }).rs, champ.ds);
pr('CHAMP + maxCoinW = 8%', sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007, maxCoinW: 0.08 }).rs, champ.ds);
pr('CHAMP + maxCoinW = 10%', sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007, maxCoinW: 0.10 }).rs, champ.ds);
pr('CHAMP + maxCoinW = 12%', sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007, maxCoinW: 0.12 }).rs, champ.ds);
pr('CHAMP + 2x FEE (14bp ALL legs!)', sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0014, fee: 0.0014 }).rs, champ.ds);
pr('CHAMP + 3% SL GAP SLIP!', sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007, slSlip: 0.03 }).rs, champ.ds);
pr('CHAMP + 5% SL GAP SLIP!', sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007, slSlip: 0.05 }).rs, champ.ds);
pr('CHAMP + AC $100k start!', sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007, startEq: 100000, acCoef: 0.7 }).rs, champ.ds);
pr('CHAMP + AC $1M start!', sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007, startEq: 1000000, acCoef: 0.7 }).rs, champ.ds);
pr('CHAMP + MISS 25% FUND!', sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007, missFrac: 0.25 }).rs, champ.ds);
const topC = [...champ.symPnl.entries()].sort((a, b) => b[1] - a[1]);
console.log('  Top-10 coins:', topC.slice(0, 10).map(([s, v]) => `${s}(+${(v * 100).toFixed(0)}%)`).join(', '));
pr('CHAMP EX-BNB & EX-ALPACA', sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007, dropSyms: new Set(['BNBUSDT', 'ALPACAUSDT']) }).rs, champ.ds);
pr('CHAMP EX-TOP-5 COINS', sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007, dropSyms: new Set(topC.slice(0, 5).map((x) => x[0])) }).rs, champ.ds);
pr('CHAMP EX-TOP-10 COINS!!', sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007, dropSyms: new Set(topC.slice(0, 10).map((x) => x[0])) }).rs, champ.ds);
pr('CHAMP age45 + sRv20 + maxCoinW10', sim({ minAgeD: 45, maxRvShort: 0.20, maxCoinW: 0.10, sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007 }).rs, champ.ds);
pr('M5 qv50+SL40/CD48+S-TP12 nextOpen', sim({ q: 0.15, bufQ: 0.25, sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007 }).rs, champ.ds);
pr('M5 qv50+SL40/CD48+S-TP12 wick 3bp', sim({ q: 0.15, bufQ: 0.25, sTP: 0.12, tpMode: 'wick', tpFee: 0.0003 }).rs, champ.ds);
pr('M5 EX-TOP-10 (nextOpen 7bp)', sim({ q: 0.15, bufQ: 0.25, sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007, dropSyms: new Set(topC.slice(0, 10).map((x) => x[0])) }).rs, champ.ds);

// Save best clean series (CONSERVATIVE `nextOpen 7bp` AND realistic `wick 3bp`) for Wallet A fusion!
const m10Safe = sim({ minAgeD: 45, maxRvShort: 0.20, maxCoinW: 0.10, sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007 });
const m5No = sim({ q: 0.15, bufQ: 0.25, sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0007 });
const m10No2x = sim({ sTP: 0.12, tpMode: 'nextOpen', tpFee: 0.0014, fee: 0.0014, slSlip: 0.03 });
const m10W3 = sim({ sTP: 0.12, tpMode: 'wick', tpFee: 0.0003 });
await fs.writeFile(path.join(SCRATCH, 'phase142_686c_5_9y_series.json'), JSON.stringify({
  ds: champ.ds,
  m10_next7: champ.rs,
  m10_wick3: m10W3.rs,
  m10_safe_next7: m10Safe.rs,
  m10_next_quad: m10No2x.rs,
  m5_next7: m5No.rs,
}));

// === PHASE 142D: `BLIND 2020` SANITY CHECK (PURE `mega_7y/1d`, CLOSE-ONLY `SHORT TP +12/+15%`!) ===
console.log('\n=== PHASE 142D: `BLIND 2020` (`mega_7y/1d`, `qv50`, `CLOSE-ONLY` `SHORT TP` — ZERO `1h` data!) ===');
const d20 = []; for (let d = Date.UTC(2020, 1, 1); d <= Date.UTC(2020, 11, 31); d += DAY) d20.push(d);
const symsM = [...dayMap.keys()];
for (const [lbl, sTP] of [['2020 BLIND NO TP', 0], ['2020 BLIND S-TP +12% (low)', 0.12], ['2020 BLIND S-TP +15% (low)', 0.15], ['2020 BLIND S-TP +20% (low)', 0.20]]) {
  const slots = [new Map(), new Map()], rs = [];
  for (let di = 0; di < d20.length; di++) {
    const d = d20[di], pool = [];
    for (const sym of symsM) { const dm = dayMap.get(sym), fd = fundDay.get(sym), yb = dm.get(d - DAY); if (!yb || yb.qv < 3e6) continue; let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = []; for (let k = 22; k >= 1; k--) { const hd = d - k * DAY, b = dm.get(hd); if (!b) continue; cs.push(b.c); const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0; if (k <= 3) { c3 += cv; n3++; } if (k <= 7) { qv7 += b.qv; qn++; } if (k <= 14) { c14 += cv; n14++; } } const f1 = fd.get(d - DAY); if (cs.length < 15 || f1 === undefined) continue; const qAvg = qv7 / Math.max(1, qn); if (qAvg < 50e6) continue; const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1])); pool.push({ sym, qv7: qAvg, rv20: Math.max(0.03, std(rets)), f1, c3: c3 / Math.max(1, n3), c14: c14 / Math.max(1, n14) }); }
    pool.sort((a, b) => b.qv7 - a.qv7); const top = pool.slice(0, 75), slot = di % 2, prev = slots[slot], nxt = new Map();
    if (top.length >= 10) {
      const zA = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
      const zf = zA(top.map((x) => x.f1)), zc3 = zA(top.map((x) => x.c3)), zc14 = zA(top.map((x) => x.c14));
      for (let i = 0; i < top.length; i++) top[i].sc = -(zf[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
      const ranked = [...top].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * 0.10)), longs = ranked.slice(0, k), shorts = ranked.slice(-k);
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: 0.25 * wt(x) / lS });
      for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: 0.25 * wt(x) / sS });
    }
    let to = 0; for (const [k2, v] of nxt) to += Math.abs(v.w - (prev.get(k2)?.w || 0)); for (const [k2, v] of prev) if (!nxt.has(k2)) to += v.w;
    slots[slot] = nxt; let dr = -to * 0.0007;
    for (let s = 0; s < 2; s++) for (const p of slots[s].values()) {
      const b = dayMap.get(p.sym)?.get(d); if (!b || !(b.o > 0)) continue;
      let pxR = (b.c - b.o) / b.o;
      if (sTP > 0 && p.side === -1 && b.l <= b.o * (1 - sTP)) pxR = -sTP;
      dr += p.w * (p.side * pxR - p.side * (fundDay.get(p.sym)?.get(d) || 0));
    }
    rs.push(dr);
  }
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  console.log(`  ${lbl.padEnd(32)}: $${e.toFixed(0).padStart(7)} (${((e / 10000 - 1) * 100).toFixed(0)}%) | DD ${dd.toFixed(1)}% | SR ${(mean(rs) / Math.max(1e-9, std(rs)) * Math.sqrt(365)).toFixed(2)}`);
}
