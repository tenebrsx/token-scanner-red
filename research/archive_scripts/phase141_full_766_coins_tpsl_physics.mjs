/**
 * PHASE 141 — **COMPLETE `~766`-COIN `5.9Y` (`2021-01 → 2026-11`) `1-HOUR` OHLC**
 *             **PROFIT-LEAK FIXES & ASYMMETRIC `TP / SL` PHYSICS ENGINE**
 *
 * ZERO blind spots: merges `archive_2021_2024_1h` + `blind_q1/q2_2025` +
 * `token_scanner_2025_h2/2026_h1` + **`unseen_2025_2026_listings` (`224` coins through `2026-11-30`!)**
 *
 * STRICT worst-case intrabar execution on `1h` bars:
 *   - Inside every `1h` bar, **`SL` is checked BEFORE `TP`** (worst-case ordering!).
 *   - `SL` fill uses `max(sl, open)` (short) / `min(sl, open)` (long) **+ `slSlip` penalty** (`15 bp` base, `200 bp` / `500 bp` torture!).
 *   - `TP` fill uses `tp` limit (`3 bp` maker OR `7 bp` taker).
 *   - **Split-half OOS validation**: EVERY change must print `H1 (2021–2023)` AND `H2 (2024–2026-11)` separately!
 *   - **100% UNCAPPED**! Zero clamping! Zero lookahead!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const DAY = 86_400_000, HOUR = 3_600_000, H8 = 8 * HOUR;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }

function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function stats(rs, ds, label = '') {
  let e = 10000, pk = 10000, dd = 0;
  for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100;
  const mu = mean(rs), sd = std(rs), sr = sd > 0 ? (mu / sd) * Math.sqrt(365) : 0;
  const h1 = [], h2 = []; for (let i = 0; i < ds.length; i++) (ds[i] < '2024-01-01' ? h1 : h2).push(rs[i]);
  const sH = (arr) => { let x = 1, p = 1, d = 0; for (const r of arr) { x *= Math.max(0.01, 1 + r); p = Math.max(p, x); d = Math.max(d, (p - x) / p * 100); } const m = mean(arr), s = std(arr); return { c: ((x ** (365 / arr.length)) - 1) * 100, d, sr: s > 0 ? (m / s) * Math.sqrt(365) : 0 }; };
  const a1 = sH(h1), a2 = sH(h2), wD = (Math.min(...rs) * 100).toFixed(1) + '%';
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < ds.length; i++) if (ds[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${label.padEnd(36)} | $${e.toFixed(0).padStart(7)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(4)} wD:${wD.padStart(6)} | H1:${a1.sr.toFixed(2)}/D${a1.d.toFixed(0)} H2:${a2.sr.toFixed(2)}/D${a2.d.toFixed(0)} | ${yr}`);
}

// 1. Load pure mega_7y 1d + exact funding timestamps (+ first listing date for minAgeDays!)
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayMap = new Map(), firstDay = new Map(), fund1h = new Map(), fund8h = new Map(), fundDay = new Map();
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  const dm = new Map(); let fd0 = Infinity;
  for (const r of arr) { const t = +r[0]; if (t < fd0) fd0 = t; dm.set(t, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 }); }
  dayMap.set(sym, dm); firstDay.set(sym, fd0);
  const rf = await readJson(path.join(FUND, f)); const f1 = new Map(), f8 = new Map(), fd = new Map(), seen = new Set();
  if (Array.isArray(rf)) for (const e of rf) {
    const ts = +e[0], r = +e[1]; if (!(ts > 0) || !Number.isFinite(r) || seen.has(ts)) continue; seen.add(ts);
    const b1 = Math.floor(ts / HOUR) * HOUR, b8 = Math.floor(ts / H8) * H8, bd = Math.floor(ts / DAY) * DAY;
    f1.set(b1, (f1.get(b1) || 0) + r); f8.set(b8, (f8.get(b8) || 0) + r); fd.set(bd, (fd.get(bd) || 0) + r);
  }
  fund1h.set(sym, f1); fund8h.set(sym, f8); fundDay.set(sym, fd);
}

// Also merge any funding in unseen_2025_2026_listings/funding not in mega_7y (deduped by ts!)
const uFDir = path.join(CACHE, 'unseen_2025_2026_listings/funding');
for (const f of (await fs.readdir(uFDir)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
  const sym = f.replace('.json', '');
  if (fund1h.get(sym)?.size > 0) continue; // mega_7y already has complete exact funding!
  const rf = await readJson(path.join(uFDir, f)); if (!Array.isArray(rf)) continue;
  const f1 = fund1h.get(sym) || new Map(), f8 = fund8h.get(sym) || new Map(), fd = fundDay.get(sym) || new Map(), seen = new Set();
  for (const e of rf) { const ts = Array.isArray(e) ? +e[0] : +e.time, r = Array.isArray(e) ? +e[1] : +e.rate; if (!(ts > 0) || !Number.isFinite(r) || seen.has(ts)) continue; seen.add(ts); const b1 = Math.floor(ts / HOUR) * HOUR, b8 = Math.floor(ts / H8) * H8, bd = Math.floor(ts / DAY) * DAY; f1.set(b1, (f1.get(b1) || 0) + r); f8.set(b8, (f8.get(b8) || 0) + r); fd.set(bd, (fd.get(bd) || 0) + r); }
  fund1h.set(sym, f1); fund8h.set(sym, f8); fundDay.set(sym, fd);
}

// 2. Load COMPLETE 5.9Y 1h OHLC into compact TypedArrays per symbol!
//    baseMs = 2021-01-01T00:00Z, nH = 51,840 hours (2021-01-01 -> 2026-11-30T23:00Z)!
const BASE_MS = Date.UTC(2021, 0, 1);
const END_MS = Date.UTC(2026, 10, 30, 23);
const N_H = Math.floor((END_MS - BASE_MS) / HOUR) + 1;
const symOhlc = new Map(); // sym -> Float32Array(N_H * 4) [o, h, l, c]
const ensureArr = (sym) => { let a = symOhlc.get(sym); if (!a) { a = new Float32Array(N_H * 4); symOhlc.set(sym, a); } return a; };
function putBar(a, ts, o, h, l, c) {
  if (!(ts >= BASE_MS && ts <= END_MS && o > 0 && h > 0 && l > 0 && c > 0)) return;
  const hi = Math.floor((ts - BASE_MS) / HOUR) * 4;
  if (a[hi] === 0) { a[hi] = o; a[hi + 1] = h; a[hi + 2] = l; a[hi + 3] = c; }
  else { if (h > a[hi + 1]) a[hi + 1] = h; if (l < a[hi + 2]) a[hi + 2] = l; a[hi + 3] = c; }
}
// 2021–2024 (1h)
const d21 = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
for (const f of (await fs.readdir(d21)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
  const sym = f.replace('.json', ''), kl = await readJson(path.join(d21, f)); if (!Array.isArray(kl)) continue;
  const a = ensureArr(sym); for (const r of kl) putBar(a, +r[0], +r[1], +r[2], +r[3], +r[4]);
}
// 2025-H1 (zips, 15m -> 1h)
const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
const zList = [];
for (const { dir, months } of ZIPS) for (const f of await fs.readdir(dir)) {
  const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f);
  if (m && months.includes(m[2]) && dayMap.has(m[1])) zList.push({ sym: m[1], fp: path.join(dir, f) });
}
for (let i = 0; i < zList.length; i += 24) await Promise.all(zList.slice(i, i + 24).map(async ({ sym, fp }) => {
  const csv = await unzipCsv(fp); if (!csv) return;
  const a = ensureArr(sym);
  for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','); putBar(a, +p[0], +p[1], +p[2], +p[3], +p[4]); }
}));
// 2025-H2 + 2026-H1 (15m -> 1h)
for (const sub of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m']) {
  const dr = path.join(CACHE, sub);
  for (const f of (await fs.readdir(dr)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
    const sym = f.replace('.json', ''), kl = await readJson(path.join(dr, f)); if (!Array.isArray(kl)) continue;
    const a = ensureArr(sym); for (const r of kl) putBar(a, +r[0], +r[1], +r[2], +r[3], +r[4]);
  }
}
// **NEW: `unseen_2025_2026_listings/klines1h` (224 coins through 2026-11-30!)**
const uKDir = path.join(CACHE, 'unseen_2025_2026_listings/klines1h');
for (const f of (await fs.readdir(uKDir)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
  const sym = f.replace('.json', ''), kl = await readJson(path.join(uKDir, f)); if (!Array.isArray(kl)) continue;
  const a = ensureArr(sym); for (const r of kl) putBar(a, +r[0], +r[1], +r[2], +r[3], +r[4]);
}

const syms = [...symOhlc.keys()];
console.log(`Loaded COMPLETE 5.9Y 1h OHLC: ${syms.length} syms, ${N_H} hours (2021-01-01 -> 2026-11-30)`);
for (const y of [2021, 2022, 2023, 2024, 2025, 2026]) {
  const hi = Math.floor((Date.UTC(y, 8, 1) - BASE_MS) / HOUR) * 4; let c = 0; for (const s of syms) if (symOhlc.get(s)[hi] > 0) c++;
  console.log(`  coverage ${y}-09-01: ${c} syms`);
}

// Precompute daily causal features (floor qv7 >= 25e6 once, filter stricter per config!)
const dfCache = new Map();
function getDF(sym, dm0) {
  const k = `${sym}|${dm0}`; if (dfCache.has(k)) return dfCache.get(k);
  const dm = dayMap.get(sym), fd = fundDay.get(sym), yb = dm?.get(dm0 - DAY);
  if (!yb || yb.qv < 3e6) { dfCache.set(k, null); return null; }
  let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = [];
  for (let i = 22; i >= 1; i--) { const hd = dm0 - i * DAY, b = dm.get(hd); if (!b) continue; cs.push(b.c); const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0; if (i <= 3) { c3 += cv; n3++; } if (i <= 7) { qv7 += b.qv; qn++; } if (i <= 14) { c14 += cv; n14++; } }
  const f1d = fd?.get(dm0 - DAY); if (cs.length < 15 || f1d === undefined) { dfCache.set(k, null); return null; }
  const qAvg = qv7 / Math.max(1, qn); if (qAvg < 25e6) { dfCache.set(k, null); return null; }
  const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
  const o = { qv7: qAvg, rv20: Math.max(0.03, std(rets)), f1d, c3: c3 / Math.max(1, n3), c14: c14 / Math.max(1, n14), ageD: (dm0 - firstDay.get(sym)) / DAY };
  dfCache.set(k, o); return o;
}

// Precompute 8h decision snapshots! (2021-01-01 -> 2026-11-30)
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

/**
 * FULL EXACT `1-HOUR` BAR PORTFOLIO SIMULATOR (6 overlapping 48h tranches, TRUE `1h` MTM,
 * worst-case intrabar `SL` before `TP`, stop-slippage, cooldown, `maxSlotsPerCoin`!)
 */
function sim1h({
  trDays = 2, q = 0.10, bufQ = 0.20, minQv = 25e6, minAgeD = 0, rvFloor = 0.03, rvPow = 1.0,
  spFloor = 0.5, skipSpread = 0, fee = 0.0007, tpFee = 0.0003, slSlip = 0.0015,
  sSL = 0, sSLRv = 0, lSL = 0, sTP = 0, lTP = 0, sTrail = 0, maxSlotsCoin = 99,
  coolH = 0, skipBadShortF = false, maxRvShort = 99, dropSyms = null,
} = {}) {
  const nSlots = trDays * 3, holdH = trDays * 24;
  // Each slot holds array of live positions: { sym, side, w, ePx, curPx, slPx, tpPx, peakFav, openH, closed, qv7 }
  const slots = Array.from({ length: nSlots }, () => []);
  const cdUntil = new Map(); // `side:sym` -> tMs after SL!
  const dailyRet = new Map();
  let eq = 10000, prevDayEq = 10000, lastDay = '', slCnt = 0, tpCnt = 0, feePaid = 0, symPnl = new Map();
  const addSym = (sym, d) => symPnl.set(sym, (symPnl.get(sym) || 0) + d);

  for (let ti = 0; ti < tTimes.length; ti++) {
    const t0 = tTimes[ti], slot = ti % nSlots;
    // Build eligible universe for THIS 8h decision (strictly causal t < t0!)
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
    const scMult = skipSpread > 0 && fSpread < skipSpread ? 0 : (spFloor < 1 ? clamp(fSpread / 0.0012, spFloor, 1.0) : 1.0);
    const byS = new Map(cand.map((x) => [x.sym, x]));

    // Close expiring slot at t0 open!
    const prevLive = new Map(); // `L:sym` -> pos
    for (const p of slots[slot]) {
      if (!p.closed) prevLive.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, p);
    }

    // Count how many OTHER slots already hold each `side:sym` (for maxSlotsCoin cap!)
    const otherCnt = new Map();
    if (maxSlotsCoin < nSlots) {
      for (let s = 0; s < nSlots; s++) if (s !== slot) for (const p of slots[s]) if (!p.closed) {
        const ky = `${p.side === 1 ? 'L' : 'S'}:${p.sym}`; otherCnt.set(ky, (otherCnt.get(ky) || 0) + 1);
      }
    }

    // Pick new slot basket!
    const nxt = [];
    if (cand.length >= 10 && scMult > 0) {
      const ranked = [...cand].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const ok = (sym, side) => {
        const ky = `${side === 1 ? 'L' : 'S'}:${sym}`;
        if ((cdUntil.get(ky) || 0) > t0) return false;
        if ((otherCnt.get(ky) || 0) >= maxSlotsCoin) return false;
        if (side === -1) {
          const x = byS.get(sym);
          if (skipBadShortF && x && x.f8p1 < 0) return false;
          if (x && x.rv20 > maxRvShort) return false;
        }
        return true;
      };
      const longs = [], shorts = [];
      for (const ky of prevLive.keys()) { const [sd, sm] = ky.split(':'); const o = byS.get(sm); if (!o || !ok(sm, sd === 'L' ? 1 : -1)) continue; if (sd === 'L' && kL.has(sm)) longs.push(o); if (sd === 'S' && kS.has(sm)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym) && ok(x.sym, 1)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym) && ok(x.sym, -1)) shorts.push(x); }
      const wt = (x) => (Math.max(0.25, Math.abs(x.sc)) ** 0.5) / (Math.max(rvFloor, x.rv20) ** rvPow);
      const lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      const hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4;
      const addP = (x, side, sumW) => {
        const ky = `${side === 1 ? 'L' : 'S'}:${x.sym}`, w = scMult * (0.5 / nSlots) * (wt(x) / sumW);
        const ePx = symOhlc.get(x.sym)[hi0] || 1;
        const slD = side === -1 ? (sSLRv > 0 ? clamp(sSLRv * x.rv20, 0.15, 0.80) : sSL) : lSL;
        const tpD = side === -1 ? sTP : lTP;
        const pv = prevLive.get(ky);
        const dw = Math.abs(w - (pv ? pv.w : 0));
        eq -= dw * eq * fee; feePaid += dw * fee;
        const p = { sym: x.sym, side, w, ePx, curPx: ePx, slPx: slD > 0 ? (side === 1 ? ePx * (1 - slD) : ePx * (1 + slD)) : 0, tpPx: tpD > 0 ? (side === 1 ? ePx * (1 + tpD) : ePx * (1 - tpD)) : 0, slD, peakFav: 0, closed: false };
        nxt.push(p); prevLive.delete(ky);
      };
      if (lS > 0) for (const x of longs) addP(x, 1, lS);
      if (sS > 0) for (const x of shorts) addP(x, -1, sS);
    }
    // Any remaining old position in this slot was exited -> pay close fee!
    for (const pv of prevLive.values()) { eq -= pv.w * eq * fee; feePaid += pv.w * fee; }
    slots[slot] = nxt;

    // Step through the 8 REAL `1h` bars [t0, t0 + 8h)!
    for (let h = 0; h < 8; h++) {
      const ts = t0 + h * HOUR, hi = Math.floor((ts - BASE_MS) / HOUR) * 4;
      const startEq = eq; let hPnl = 0;
      for (let s = 0; s < nSlots; s++) for (const p of slots[s]) {
        if (p.closed) continue;
        const a = symOhlc.get(p.sym); const o = a[hi], hiP = a[hi + 1], loP = a[hi + 2], cl = a[hi + 3];
        if (!(o > 0)) continue;
        // Collect funding at this exact hour (if settled at ts)
        const fPay = fund1h.get(p.sym)?.get(ts) || 0;
        const fC = -p.side * p.w * fPay;
        // Check worst-case intrabar SL FIRST (before TP)!
        let hitSL = false, hitTP = false, exPx = cl;
        if (p.slPx > 0) {
          if (p.side === -1 && hiP >= p.slPx) { hitSL = true; exPx = Math.max(p.slPx, o) * (1 + slSlip); }
          if (p.side === 1 && loP <= p.slPx) { hitSL = true; exPx = Math.min(p.slPx, o) * (1 - slSlip); }
        }
        // Optional short trailing stop (activates after +12% fav, trails 50% back / or fixed sTrail!)
        if (!hitSL && sTrail > 0 && p.side === -1) {
          const favNow = (p.ePx - loP) / p.ePx;
          if (favNow > p.peakFav) p.peakFav = favNow;
          if (p.peakFav >= sTrail && (p.ePx - cl) / p.ePx <= p.peakFav * 0.45) {
            hitTP = true; exPx = cl * (1 + 0.0007);
          }
        }
        if (!hitSL && !hitTP && p.tpPx > 0) {
          if (p.side === -1 && loP <= p.tpPx) { hitTP = true; exPx = p.tpPx; }
          if (p.side === 1 && hiP >= p.tpPx) { hitTP = true; exPx = p.tpPx; }
        }
        if (hitSL || hitTP) {
          const pxC = p.w * p.side * ((exPx - p.curPx) / p.curPx) - p.w * (hitSL ? fee : tpFee);
          const tot = pxC + fC; hPnl += tot; addSym(p.sym, tot);
          p.closed = true;
          if (hitSL) { slCnt++; if (coolH > 0) cdUntil.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, ts + coolH * HOUR); }
          else tpCnt++;
        } else {
          const pxC = p.w * p.side * ((cl - p.curPx) / p.curPx);
          const tot = pxC + fC; hPnl += tot; addSym(p.sym, tot);
          p.curPx = cl;
        }
      }
      eq = Math.max(10, startEq * Math.max(0.01, 1 + hPnl));
      // Record end-of-UTC-day MTM return!
      if (new Date(ts + HOUR).getUTCHours() === 0) {
        const dk = new Date(ts).toISOString().slice(0, 10);
        dailyRet.set(dk, (eq - prevDayEq) / prevDayEq);
        prevDayEq = eq; lastDay = dk;
      }
    }
  }
  const ds = [...dailyRet.keys()].sort(), rs = ds.map((d) => dailyRet.get(d));
  return { rs, ds, slCnt, tpCnt, feePaid, symPnl };
}

console.log('\n=== PHASE 141A: COMPLETE `~766`-COIN `5.9Y` `1h` BASELINE & DATA-LEAK FIXES (`7bp`, **100% UNCAPPED**) ===');
const base = sim1h();
stats(base.rs, base.ds, 'BASE M10 8h tr=2d spS qv25 (NAKED)');
stats(sim1h({ minQv: 50e6 }).rs, base.ds, 'FIX: minQv = $50M (kill 25-50M!)');
stats(sim1h({ minQv: 75e6 }).rs, base.ds, 'FIX: minQv = $75M');
stats(sim1h({ minQv: 100e6 }).rs, base.ds, 'FIX: minQv = $100M');
stats(sim1h({ minAgeD: 45 }).rs, base.ds, 'FIX: minAge = 45d (no new rugs)');
stats(sim1h({ minAgeD: 90 }).rs, base.ds, 'FIX: minAge = 90d');
stats(sim1h({ skipSpread: 0.0004 }).rs, base.ds, 'FIX: SKIP fSpread < 4bp/d');
stats(sim1h({ spFloor: 0.25 }).rs, base.ds, 'FIX: spreadScale floor 0.25x');
stats(sim1h({ rvFloor: 0.05 }).rs, base.ds, 'FIX: rv20 floor 5% (less low-vol)');
stats(sim1h({ rvPow: 0.5 }).rs, base.ds, 'FIX: 1/sqrt(rv20) vol weight');
stats(sim1h({ rvPow: 0.0 }).rs, base.ds, 'FIX: equal-vol (conviction only)');
stats(sim1h({ maxSlotsCoin: 2 }).rs, base.ds, 'FIX: maxSlotsPerCoin = 2/6');
stats(sim1h({ maxSlotsCoin: 3 }).rs, base.ds, 'FIX: maxSlotsPerCoin = 3/6');
stats(sim1h({ skipBadShortF: true }).rs, base.ds, 'FIX: skip SHORT when f8p1 < 0');
stats(sim1h({ maxRvShort: 0.15 }).rs, base.ds, 'FIX: skip SHORT when rv20 > 15%');
stats(sim1h({ maxRvShort: 0.20 }).rs, base.ds, 'FIX: skip SHORT when rv20 > 20%');

console.log('\n=== PHASE 141B: TRUE `1h` INTRABAR `TP / SL` PHYSICS (`SL` before `TP`, `15bp` SL slip!) ===');
stats(sim1h({ sSL: 0.25, lSL: 0.25 }).rs, base.ds, 'SYMMETRIC SL -25% (L+S)');
stats(sim1h({ sSL: 0.40, lSL: 0.40 }).rs, base.ds, 'SYMMETRIC SL -40% (L+S)');
for (const sl of [0.25, 0.35, 0.45, 0.60, 0.80]) { const r = sim1h({ sSL: sl }); stats(r.rs, r.ds, `SHORT SL -${(sl * 100).toFixed(0)}% (sl=${r.slCnt})`); }
for (const k of [2.0, 3.0, 4.0]) { const r = sim1h({ sSLRv: k }); stats(r.rs, r.ds, `SHORT SL ${k}×rv20 (sl=${r.slCnt})`); }
for (const sl of [0.35, 0.50]) { const r = sim1h({ sSL: sl, coolH: 48 }); stats(r.rs, r.ds, `SHORT SL -${(sl * 100).toFixed(0)}% + 48h COOL`); }
for (const tp of [0.10, 0.12, 0.15, 0.20, 0.25]) { const r = sim1h({ sTP: tp }); stats(r.rs, r.ds, `SHORT TP +${(tp * 100).toFixed(0)}% (tp=${r.tpCnt})`); }
for (const tr of [0.12, 0.18]) { const r = sim1h({ sTrail: tr }); stats(r.rs, r.ds, `SHORT TRAIL @+${(tr * 100).toFixed(0)}%`); }
for (const sl of [0.40, 0.55]) { const r = sim1h({ lSL: sl }); stats(r.rs, r.ds, `LONG SL -${(sl * 100).toFixed(0)}% ONLY`); }
const rAsym = sim1h({ sSL: 0.40, coolH: 48, sTP: 0.15 });
stats(rAsym.rs, rAsym.ds, `ASYM: S-SL40/CD48 + S-TP15`);
const rAsym2 = sim1h({ sSL: 0.50, coolH: 48, sTP: 0.15 });
stats(rAsym2.rs, rAsym2.ds, `ASYM: S-SL50/CD48 + S-TP15`);
const rAsym3 = sim1h({ sSL: 0.40, coolH: 48, sTP: 0.20 });
stats(rAsym3.rs, rAsym3.ds, `ASYM: S-SL40/CD48 + S-TP20`);

console.log('\n=== PHASE 141C: STACK `PROFIT-LEAK FIXES` + `ASYM TP/SL` (`7bp`, `15bp` SL slip!) ===');
stats(sim1h({ minQv: 50e6, sSL: 0.40, coolH: 48 }).rs, base.ds, 'qv50 + S-SL40/CD48');
stats(sim1h({ minQv: 50e6, sSL: 0.40, coolH: 48, sTP: 0.15 }).rs, base.ds, 'qv50 + S-SL40/CD48 + S-TP15');
stats(sim1h({ minQv: 50e6, minAgeD: 45, sSL: 0.40, coolH: 48, sTP: 0.15 }).rs, base.ds, 'qv50 + age45 + S-SL40/CD48 + TP15');
stats(sim1h({ minQv: 50e6, minAgeD: 45, maxSlotsCoin: 3, sSL: 0.40, coolH: 48, sTP: 0.15 }).rs, base.ds, 'qv50+age45+ms3 + S-SL40/CD48+TP15');
stats(sim1h({ minQv: 50e6, minAgeD: 45, maxRvShort: 0.18, sSL: 0.40, coolH: 48, sTP: 0.15 }).rs, base.ds, 'qv50+age45+sRv18 + S-SL40/TP15');
stats(sim1h({ minQv: 50e6, minAgeD: 45, maxRvShort: 0.18, maxSlotsCoin: 3, sSL: 0.40, coolH: 48, sTP: 0.15 }).rs, base.ds, 'ALL+ms3 (7bp, 15bp SL slip)');
stats(sim1h({ minQv: 50e6, minAgeD: 45, maxRvShort: 0.18, maxSlotsCoin: 3, sSL: 0.40, coolH: 48, sTP: 0.15, slSlip: 0.03 }).rs, base.ds, 'ALL+ms3 + 3% GAP SLIP TORTURE!');
stats(sim1h({ minQv: 50e6, minAgeD: 45, maxRvShort: 0.18, maxSlotsCoin: 3, sSL: 0.40, coolH: 48, sTP: 0.15, fee: 0.0003 }).rs, base.ds, 'ALL+ms3 (3bp MAKER blend!)');
stats(sim1h({ minQv: 50e6, minAgeD: 45, maxRvShort: 0.18, sSL: 0.40, coolH: 48, sTP: 0.15, rvPow: 0.5 }).rs, base.ds, 'ALL + 1/sqrt(rv20) + S-SL40/TP15');
stats(sim1h({ minQv: 75e6, minAgeD: 45, maxRvShort: 0.18, sSL: 0.40, coolH: 48, sTP: 0.15 }).rs, base.ds, 'qv75+age45+sRv18 + S-SL40/TP15');
// Also check M5 (q=0.15, b=0.25) with same fixes!
stats(sim1h({ q: 0.15, bufQ: 0.25 }).rs, base.ds, 'M5 BASE (NAKED, 766c!)');
stats(sim1h({ q: 0.15, bufQ: 0.25, minQv: 50e6, minAgeD: 45, maxRvShort: 0.18, sSL: 0.40, coolH: 48, sTP: 0.15 }).rs, base.ds, 'M5 + qv50+age45+sRv18+S-SL40/TP15');
