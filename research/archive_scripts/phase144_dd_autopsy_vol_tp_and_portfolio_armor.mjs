/**
 * PHASE 144 — CUT `M10 / M5` `DD 46% → < 25%` & `wD -21% → < -10%`!
 *             1. Exact `DD 46%` & `wD -21%` forensics on `686c` `5.9Y` (`M10 qv50 S-SL40/CD48 + S-TP12 nextOpen`)!
 *             2. Test `SHORT TP = k × rv20` vs fixed `12%`, **AND** `SHORT SL` (`-30%/-40%/-50%`), **AND** `LONG` tail protection (`rvCap` / `age45` / `vol-target` / `DD-Brake` / `portfolio-scale`)!
 *             3. Test `M5` vs `M10` (`q=0.15` vs `0.10`) with **`EX-TOP-10`, `AC $100k / $1M`, `2× fee`, `3% SL slip`, `MISS 25% FUND`**!
 *             4. **EXACT `LONG + SHORT` `TP/SL` `15-MIN` VERIFICATION** on `2025-H2 + 2026-H1` (confirm `1h` isn't flattering `nextOpen` or `wick`!)
 *             5. **PORTFOLIO VOL-TARGET (`σ_target = 25% / 30% / 35%`, strictly causal `t-1` 30d realized vol, capped `<= 1.00×`!)** + **DD-BRAKE (`15% → 0.5×`)**!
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
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(7)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(4)} wD:${wD.padStart(6)} | H1:${a1.sr.toFixed(2)}/D${a1.d.toFixed(0)} H2:${a2.sr.toFixed(2)}/D${a2.d.toFixed(0)} | ${yr}`);
}

// Load pure mega_7y 1d + funding + 686c 5.9Y 1h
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
  trDays = 2, q = 0.10, bufQ = 0.20, minQv = 50e6, minAgeD = 0, maxRvShort = 99, maxRvLong = 99,
  maxCoinW = 1.0, fee = 0.0007, tpFee = 0.0007, slSlip = 0.0015, tpMode = 'nextOpen',
  sSL = 0.40, sTP = 0.12, sTPRv = 0, coolH = 48, volTgt = 0, ddBrake = 0,
  startEq = 10000, acCoef = 0, missFrac = 0, dropSyms = null, dumpWorst = false,
  reEntryAfterTp = false, sSLRv = 0, lSL = 0, lStopIfNegF = false,
} = {}) {
  const nSlots = trDays * 3, slots = Array.from({ length: nSlots }, () => []);
  const cdUntil = new Map(), dailyRet = new Map(), symPnl = new Map(), dayLegs = new Map(), histR = [];
  let eq = startEq, prevDayEq = startEq, pkEq = startEq, scVol = 1.0, brkMult = 1.0;
  for (let ti = 0; ti < tTimes.length; ti++) {
    const t0 = tTimes[ti], slot = ti % nSlots;
    // Causal daily vol-target & DD-brake (strictly lagged <= yesterday!)
    if (new Date(t0).getUTCHours() === 0 && histR.length >= 20) {
      if (volTgt > 0) { const rv = std(histR.slice(-30)) * Math.sqrt(365); scVol = clamp(volTgt / Math.max(0.08, rv), 0.30, 1.00); }
      if (ddBrake > 0) { const curDd = (pkEq - eq) / pkEq; brkMult = curDd >= ddBrake ? 0.50 : (curDd <= ddBrake * 0.5 ? 1.00 : brkMult); }
    }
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
    const scMult = clamp(fSpread / 0.0012, 0.5, 1.0) * scVol * brkMult;
    const byS = new Map(cand.map((x) => [x.sym, x]));
    const prevLive = new Map(); for (const p of slots[slot]) if (!p.closed) prevLive.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, p);
    const otherW = new Map();
    if (maxCoinW < 1) for (let s = 0; s < nSlots; s++) if (s !== slot) for (const p of slots[s]) if (!p.closed) otherW.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, (otherW.get(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`) || 0) + p.w);
    const nxt = [];
    if (cand.length >= 10) {
      const ranked = [...cand].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const ok = (sym, side) => { const ky = `${side === 1 ? 'L' : 'S'}:${sym}`; if ((cdUntil.get(ky) || 0) > t0) return false; const x = byS.get(sym); if (side === -1 && x?.rv20 > maxRvShort) return false; if (side === 1 && x?.rv20 > maxRvLong) return false; return true; };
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
        const ePx = symOhlc.get(x.sym)[hi0] || 1;
        const slD = side === -1 ? (sSLRv > 0 ? clamp(sSLRv * x.rv20, 0.20, 0.70) : sSL) : lSL;
        const tpD = side === -1 ? (sTPRv > 0 ? clamp(sTPRv * x.rv20, 0.06, 0.35) : sTP) : 0;
        const pv = prevLive.get(ky), dw = Math.abs(w - (pv ? pv.w : 0));
        eq -= dw * eq * fee;
        if (acCoef > 0 && dw > 0) eq -= dw * eq * acCoef * x.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, x.qv7));
        nxt.push({ sym: x.sym, side, w, ePx, curPx: ePx, slPx: slD > 0 ? (side === 1 ? ePx * (1 - slD) : ePx * (1 + slD)) : 0, tpPx: tpD > 0 ? (side === -1 ? ePx * (1 - tpD) : ePx * (1 + tpD)) : 0, closed: false, pendTp: false, qv7: x.qv7, rv20: x.rv20 });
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
        if (p.pendTp) { const pxC = p.w * p.side * ((o - p.curPx) / p.curPx) - p.w * tpFee; hPnl += pxC + fC; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + pxC + fC); if (dumpWorst) { const m = dayLegs.get(dk) || new Map(); m.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, (m.get(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`) || 0) + pxC + fC); dayLegs.set(dk, m); } p.closed = true; continue; }
        let hitSL = false, hitTP = false, exPx = cl;
        if (p.slPx > 0) { if (p.side === -1 && hiP >= p.slPx) { hitSL = true; exPx = Math.max(p.slPx, o) * (1 + slSlip); } if (p.side === 1 && loP <= p.slPx) { hitSL = true; exPx = Math.min(p.slPx, o) * (1 - slSlip); } }
        if (!hitSL && p.tpPx > 0) {
          if (tpMode === 'wick' && ((p.side === -1 && loP <= p.tpPx) || (p.side === 1 && hiP >= p.tpPx))) { hitTP = true; exPx = p.tpPx; }
          else if (tpMode === 'nextOpen' && ((p.side === -1 && cl <= p.tpPx) || (p.side === 1 && cl >= p.tpPx))) p.pendTp = true;
        }
        const pxC = hitSL || hitTP ? p.w * p.side * ((exPx - p.curPx) / p.curPx) - p.w * (hitSL ? fee : tpFee) : p.w * p.side * ((cl - p.curPx) / p.curPx);
        const tot = pxC + fC; hPnl += tot; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + tot);
        if (dumpWorst) { const m = dayLegs.get(dk) || new Map(); m.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, (m.get(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`) || 0) + tot); dayLegs.set(dk, m); }
        if (hitSL || hitTP) { p.closed = true; if (hitSL && coolH > 0) cdUntil.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, ts + coolH * HOUR); }
        else p.curPx = cl;
      }
      eq = Math.max(10, startEq * Math.max(0.01, 1 + hPnl));
      if (new Date(ts + HOUR).getUTCHours() === 0) {
        const dr = (eq - prevDayEq) / prevDayEq; dailyRet.set(dk, dr); histR.push(dr);
        prevDayEq = eq; if (eq > pkEq) pkEq = eq;
      }
    }
  }
  const ds = [...dailyRet.keys()].sort(), rs = ds.map((d) => dailyRet.get(d));
  if (dumpWorst) {
    console.log('\n  [WORST-8 DAYS & MAX-DD FORENSICS for `M10 qv50 S-SL40/CD48 + S-TP12 nextOpen`]:');
    const bad = ds.map((d, i) => ({ d, r: rs[i] })).sort((a, b) => a.r - b.r).slice(0, 8);
    for (const b of bad) {
      const top = [...(dayLegs.get(b.d)?.entries() || [])].sort((x, y) => x[1] - y[1]).slice(0, 4).map(([k, v]) => `${k}(${(v * 100).toFixed(1)}%)`).join(', ');
      console.log(`    ${b.d} ${(b.r * 100).toFixed(2).padStart(6)}% | ${top}`);
    }
    let e = 1, p = 1, pkD = '', mdd = 0, ds0 = '', de0 = '';
    for (let i = 0; i < ds.length; i++) { e *= 1 + rs[i]; if (e > p) { p = e; pkD = ds[i]; } if ((p - e) / p > mdd) { mdd = (p - e) / p; ds0 = pkD; de0 = ds[i]; } }
    console.log(`    MAX DD ${(mdd * 100).toFixed(1)}%: ${ds0} -> ${de0}`);
  }
  return { rs, ds, symPnl };
}

console.log('=== PHASE 144A: `DD 46%` & `wD -21%` FORENSICS ===');
const base = sim({ dumpWorst: true });
pr('REF M10 qv50 SL40+TP12 next7', base.rs, base.ds);

console.log('\n=== PHASE 144B: `VOL-SCALED TP (k×rv20)` + `VOL-TARGET` + `DD-BRAKE` + `LONG` TAIL CAP (`nextOpen 7bp`) ===');
for (const k of [1.5, 2.0, 2.5, 3.0]) pr(`M10 S-TP=${k}×rv20 (nextOpen 7bp)`, sim({ sTP: 0, sTPRv: k }).rs, base.ds);
for (const k of [2.5, 3.5]) pr(`M10 S-SL=${k}×rv20 + S-TP12`, sim({ sSL: 0, sSLRv: k }).rs, base.ds);
pr('M10 maxRvLong=20% + maxRvShort=20%', sim({ maxRvLong: 0.20, maxRvShort: 0.20 }).rs, base.ds);
pr('M10 age45 + maxRvL20/S20 + coinW12', sim({ minAgeD: 45, maxRvLong: 0.20, maxRvShort: 0.20, maxCoinW: 0.12 }).rs, base.ds);
pr('M10 VOL-TGT 30% (<=1.00x!)', sim({ volTgt: 0.30 }).rs, base.ds);
pr('M10 VOL-TGT 35% (<=1.00x!)', sim({ volTgt: 0.35 }).rs, base.ds);
pr('M10 VOL-TGT 40% (<=1.00x!)', sim({ volTgt: 0.40 }).rs, base.ds);
pr('M10 DD-BRAKE 15%->0.5x', sim({ ddBrake: 0.15 }).rs, base.ds);
pr('M10 VT35% + DD-BRAKE 15%->0.5x', sim({ volTgt: 0.35, ddBrake: 0.15 }).rs, base.ds);
pr('M10 VT35% + age45 + coinW12 + TP12', sim({ volTgt: 0.35, minAgeD: 45, maxCoinW: 0.12 }).rs, base.ds);
pr('M10 qv50+age45+VT35+TP12 (wick3!)', sim({ volTgt: 0.35, minAgeD: 45, maxCoinW: 0.12, tpMode: 'wick', tpFee: 0.0003 }).rs, base.ds);

console.log('\n=== PHASE 144C: `M5 (q=0.15, b=0.25)` WITH `VT / DD-BRAKE / COINW / AGE` (`nextOpen 7bp` & `wick3`) ===');
const m5B = sim({ q: 0.15, bufQ: 0.25 });
pr('M5 BASE SL40+TP12 next7', m5B.rs, base.ds);
pr('M5 VT35% + S-TP12 next7', sim({ q: 0.15, bufQ: 0.25, volTgt: 0.35 }).rs, base.ds);
pr('M5 VT30% + DD15 + S-TP12 next7', sim({ q: 0.15, bufQ: 0.25, volTgt: 0.30, ddBrake: 0.15 }).rs, base.ds);
pr('M5 VT30% + DD15 + S-TP12 (wick3!)', sim({ q: 0.15, bufQ: 0.25, volTgt: 0.30, ddBrake: 0.15, tpMode: 'wick', tpFee: 0.0003 }).rs, base.ds);
pr('M5 VT35% + S-TP12 (wick3!)', sim({ q: 0.15, bufQ: 0.25, volTgt: 0.35, tpMode: 'wick', tpFee: 0.0003 }).rs, base.ds);
pr('M5 VT35% + 2x FEE + 3% SL SLIP!', sim({ q: 0.15, bufQ: 0.25, volTgt: 0.35, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 }).rs, base.ds);
pr('M5 VT35% + AC $100k start!', sim({ q: 0.15, bufQ: 0.25, volTgt: 0.35, startEq: 100000, acCoef: 0.7 }).rs, base.ds);
pr('M5 VT35% + AC $1M start!', sim({ q: 0.15, bufQ: 0.25, volTgt: 0.35, startEq: 1000000, acCoef: 0.7 }).rs, base.ds);
const m5No = sim({ q: 0.15, bufQ: 0.25, volTgt: 0.35, tpMode: 'wick', tpFee: 0.0003 });
const m5T10 = new Set([...m5No.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pr('M5 VT35% wick3 EX-TOP-10!!', sim({ q: 0.15, bufQ: 0.25, volTgt: 0.35, tpMode: 'wick', tpFee: 0.0003, dropSyms: m5T10 }).rs, base.ds);
pr('M10 VT35% wick3 EX-TOP-10!!', sim({ volTgt: 0.35, tpMode: 'wick', tpFee: 0.0003, dropSyms: new Set([...base.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0])) }).rs, base.ds);
// Check M10 S-TP=2.0*rv20 EX-TOP-10 + wick3!
pr('M10 S-TP=2*rv20 wick3', sim({ sTP: 0, sTPRv: 2.0, tpMode: 'wick', tpFee: 0.0003 }).rs, base.ds);
pr('M5  S-TP=2*rv20 wick3 + VT35', sim({ q: 0.15, bufQ: 0.25, sTP: 0, sTPRv: 2.0, volTgt: 0.35, tpMode: 'wick', tpFee: 0.0003 }).rs, base.ds);

// Save winning vol-targeted series for final fusion!
const m10Vt = sim({ volTgt: 0.35, tpMode: 'nextOpen', tpFee: 0.0007 });
const m10VtW = sim({ volTgt: 0.35, tpMode: 'wick', tpFee: 0.0003 });
const m10VtQ = sim({ volTgt: 0.35, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 });
const m5Vt = sim({ q: 0.15, bufQ: 0.25, volTgt: 0.35, tpMode: 'nextOpen', tpFee: 0.0007 });
const m5VtW = sim({ q: 0.15, bufQ: 0.25, volTgt: 0.35, tpMode: 'wick', tpFee: 0.0003 });
await fs.writeFile(path.join(SCRATCH, 'phase144_vt_686c_5_9y.json'), JSON.stringify({
  ds: base.ds, m10_vt_n7: m10Vt.rs, m10_vt_w3: m10VtW.rs, m10_vt_quad: m10VtQ.rs, m5_vt_n7: m5Vt.rs, m5_vt_w3: m5VtW.rs,
}));
