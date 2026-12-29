/**
 * PHASE 140 — FORENSIC PROFIT-LEAK & TP/SL FOUNDATION AUTOPSY
 *
 * ZERO guesswork. We inspect EVERY SINGLE LEG of `M10 8h tr=2d spS` using
 * **REAL `1h` (`2021–2024`) + `15m` (`2025-H1 → 2026-H1`) OHLC bars** (TRUE intrabar high/low!)
 * AND EVERY SINGLE TRADE of `Wallet A` (`FS`, `CAP`, `SS_INV`) across `5.5Y`,
 * PLUS the EXACT `7.0Y mega_7y` drawdown crashes (`DD 37–47%`!).
 *
 * We measure:
 *   1. `M10 8h tr=2d`: Long vs Short split (px, fund, fee, WR, skew, kurtosis, VaR99, worst-20 legs!)
 *   2. TRUE intrabar `MFE` / `MAE` / `Giveback (MFE - netR)` histograms & quantiles!
 *   3. `rv20` bucket, `qv7` bucket, `score` bucket, `funding-interval` (8h vs 4h vs 1h) bucket!
 *   4. Conditional remaining edge AFTER unrealized return reaches `-10%, -15%, -20%, -30%` OR `+10%, +20%, +30%, +50%`!
 *   5. Conditional remaining edge AFTER funding flips against position OR widens!
 *   6. Exact `7.0Y mega_7y` `M10` max-DD autopsy (exact peak->trough dates & top-15 losing coin-days)!
 *   7. Exact `Wallet A` (`FS / CAP / SS_INV`) MFE/MAE/giveback, `slDist` bucket, hour-by-hour conditional drift!
 *   8. Saves raw `M10` hourly-bar trade paths (`phase140_m10_1h_legs.json`?) — compact summary + worst legs!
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
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const { trades: raw18 } = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase97_1m_monitor_data.json'), 'utf8'));
const DAY = 86_400_000, HOUR = 3_600_000, H8 = 8 * HOUR;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))]; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

// 1. Load pure mega_7y 1d + exact funding timestamps
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayMap = new Map(), fund1h = new Map(), fund8h = new Map(), fundDay = new Map(), fundCntDay = new Map();
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  const dm = new Map(); for (const r of arr) dm.set(+r[0], { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 });
  dayMap.set(sym, dm);
  const rf = await readJson(path.join(FUND, f)); const f1 = new Map(), f8 = new Map(), fd = new Map(), fc = new Map(), seen = new Set();
  if (Array.isArray(rf)) for (const e of rf) {
    const ts = +e[0], r = +e[1]; if (!(ts > 0) || !Number.isFinite(r) || seen.has(ts)) continue; seen.add(ts);
    const b1 = Math.floor(ts / HOUR) * HOUR, b8 = Math.floor(ts / H8) * H8, bd = Math.floor(ts / DAY) * DAY;
    f1.set(b1, (f1.get(b1) || 0) + r); f8.set(b8, (f8.get(b8) || 0) + r); fd.set(bd, (fd.get(bd) || 0) + r); fc.set(bd, (fc.get(bd) || 0) + 1);
  }
  fund1h.set(sym, f1); fund8h.set(sym, f8); fundDay.set(sym, fd); fundCntDay.set(sym, fc);
}

// 2. Autopsy `7.0Y mega_7y` `M10 24h tr=2d` worst drawdown FIRST (why DD 43.5% vs 23.3%!)
console.log('=== AUTOPSY 1: `7.0Y mega_7y` `M10 24h tr=2d` — EXACT `43.5%` MAX DRAWDOWN FORENSICS ===');
{
  const symsM = [...dayMap.keys()];
  const d7 = []; for (let d = Date.UTC(2020, 1, 1); d <= Date.UTC(2026, 11, 24); d += DAY) d7.push(d);
  const slots = [new Map(), new Map()];
  let eq = 10000, pk = 10000, pkDate = '', maxDd = 0, ddStart = '', ddEnd = '';
  const dailyLog = [];
  for (let di = 0; di < d7.length; di++) {
    const d = d7[di], pool = [];
    for (const sym of symsM) {
      const dm = dayMap.get(sym), fd = fundDay.get(sym), yb = dm.get(d - DAY); if (!yb || yb.qv < 3e6) continue;
      let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = [];
      for (let k = 22; k >= 1; k--) { const hd = d - k * DAY, b = dm.get(hd); if (!b) continue; cs.push(b.c); const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0; if (k <= 3) { c3 += cv; n3++; } if (k <= 7) { qv7 += b.qv; qn++; } if (k <= 14) { c14 += cv; n14++; } }
      const f1 = fd.get(d - DAY); if (cs.length < 15 || f1 === undefined) continue;
      const qAvg = qv7 / Math.max(1, qn); if (qAvg < 25e6) continue;
      const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
      pool.push({ sym, qv7: qAvg, rv20: Math.max(0.03, std(rets)), f1, c3: c3 / Math.max(1, n3), c14: c14 / Math.max(1, n14) });
    }
    pool.sort((a, b) => b.qv7 - a.qv7); const top = pool.slice(0, 75);
    const zA = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
    const zf = zA(top.map((x) => x.f1)), zc3 = zA(top.map((x) => x.c3)), zc14 = zA(top.map((x) => x.c14));
    for (let i = 0; i < top.length; i++) top[i].sc = -(zf[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
    const slot = di % 2, prev = slots[slot], nxt = new Map();
    if (top.length >= 10) {
      const ranked = [...top].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * 0.10)), kb = Math.max(k, Math.floor(ranked.length * 0.20));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym)), longs = [], shorts = [];
      for (const p of prev.values()) { const o = top.find((x) => x.sym === p.sym); if (!o) continue; if (p.side === 1 && kL.has(p.sym)) longs.push(o); if (p.side === -1 && kS.has(p.sym)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym)) shorts.push(x); }
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: 0.25 * (wt(x) / lS), qv7: x.qv7, rv20: x.rv20, f1: x.f1 });
      for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: 0.25 * (wt(x) / sS), qv7: x.qv7, rv20: x.rv20, f1: x.f1 });
    }
    let to = 0; for (const [k2, v] of nxt) to += Math.abs(v.w - (prev.get(k2)?.w || 0)); for (const [k2, v] of prev) if (!nxt.has(k2)) to += v.w;
    slots[slot] = nxt; let dr = -to * 0.0007; const legs = [];
    for (let s = 0; s < 2; s++) for (const p of slots[s].values()) {
      const b = dayMap.get(p.sym)?.get(d); if (!b || !(b.o > 0) || !(b.c > 0)) continue;
      const pxR = (b.c - b.o) / b.o, fR = fundDay.get(p.sym)?.get(d) || 0;
      const c = p.w * (p.side * pxR - p.side * fR); dr += c;
      legs.push({ sym: p.sym, side: p.side, w: p.w, pxR: p.side * pxR, fR: -p.side * fR, c, hi: b.h, lo: b.l, o: b.o, qv7: p.qv7 });
    }
    eq *= Math.max(0.01, 1 + dr);
    const dk = new Date(d).toISOString().slice(0, 10);
    if (eq > pk) { pk = eq; pkDate = dk; }
    const dd = (pk - eq) / pk;
    if (dd > maxDd) { maxDd = dd; ddStart = pkDate; ddEnd = dk; }
    dailyLog.push({ dk, dr, legs, dd });
  }
  console.log(`  Max DD: ${(maxDd * 100).toFixed(1)}% from ${ddStart} -> ${ddEnd}`);
  // Aggregate worst coin-days INSIDE max DD window!
  const bad = [], coinLoss = new Map();
  let lSum = 0, sSum = 0, lPx = 0, lFd = 0, sPx = 0, sFd = 0;
  for (const row of dailyLog) {
    if (row.dk >= ddStart && row.dk <= ddEnd) {
      for (const g of row.legs) {
        if (g.side === 1) { lSum += g.c; lPx += g.w * g.pxR; lFd += g.w * g.fR; } else { sSum += g.c; sPx += g.w * g.pxR; sFd += g.w * g.fR; }
        coinLoss.set(`${g.side === 1 ? 'L' : 'S'}:${g.sym}`, (coinLoss.get(`${g.side === 1 ? 'L' : 'S'}:${g.sym}`) || 0) + g.c);
        if (g.c < -0.02) bad.push({ dk: row.dk, ...g });
      }
    }
  }
  console.log(`  Inside DD window [${ddStart} -> ${ddEnd}]: LONG=${(lSum * 100).toFixed(1)}% (px ${(lPx * 100).toFixed(1)}%, fd ${(lFd * 100).toFixed(1)}%) | SHORT=${(sSum * 100).toFixed(1)}% (px ${(sPx * 100).toFixed(1)}%, fd ${(sFd * 100).toFixed(1)}%)`);
  console.log('  Top-10 DD coin losers:', [...coinLoss.entries()].sort((a, b) => a[1] - b[1]).slice(0, 10).map(([k, v]) => `${k}(${(v * 100).toFixed(1)}%)`).join(', '));
  console.log('  Worst-12 single coin-days (ALL 7Y):');
  const allBad = dailyLog.flatMap((r) => r.legs.map((g) => ({ dk: r.dk, ...g }))).sort((a, b) => a.c - b.c).slice(0, 12);
  for (const b of allBad) console.log(`    ${b.dk} ${b.side === 1 ? 'L' : 'S'} ${b.sym.padEnd(14)} w=${(b.w * 100).toFixed(1)}% c=${(b.c * 100).toFixed(2)}% (px=${(b.pxR * 100).toFixed(1)}%, fd=${(b.fR * 100).toFixed(2)}%, qv=${(b.qv7 / 1e6).toFixed(0)}M)`);
}

// 3. Build TRUE 1h OHLC array for continuous 5.5Y (2021-01-01 → 2026-06-29)!
//    Each coin: Map(hourMs -> [o, h, l, c])
console.log('\nLoading TRUE 1h OHLC bars (5.5Y) for intrabar TP/SL autopsy...');
const h1BySym = new Map();
function addH1(mp, ts, o, h, l, c) {
  if (!(ts > 0 && o > 0 && h > 0 && l > 0 && c > 0)) return;
  const hk = Math.floor(ts / HOUR) * HOUR;
  const ex = mp.get(hk);
  if (!ex) mp.set(hk, [o, h, l, c]);
  else { if (h > ex[1]) ex[1] = h; if (l < ex[2]) ex[2] = l; ex[3] = c; }
}
const d21 = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
for (const f of (await fs.readdir(d21)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
  const sym = f.replace('.json', ''), kl = await readJson(path.join(d21, f)); if (!Array.isArray(kl)) continue;
  const mp = new Map(); for (const r of kl) addH1(mp, +r[0], +r[1], +r[2], +r[3], +r[4]);
  h1BySym.set(sym, mp);
}
const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
const zList = [];
for (const { dir, months } of ZIPS) for (const f of await fs.readdir(dir)) {
  const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f);
  if (m && months.includes(m[2]) && dayMap.has(m[1])) zList.push({ sym: m[1], fp: path.join(dir, f) });
}
for (let i = 0; i < zList.length; i += 24) await Promise.all(zList.slice(i, i + 24).map(async ({ sym, fp }) => {
  const csv = await unzipCsv(fp); if (!csv) return;
  if (!h1BySym.has(sym)) h1BySym.set(sym, new Map());
  const mp = h1BySym.get(sym);
  for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','); addH1(mp, +p[0], +p[1], +p[2], +p[3], +p[4]); }
}));
for (const sub of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m']) {
  const dr = path.join(CACHE, sub);
  for (const f of (await fs.readdir(dr)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
    const sym = f.replace('.json', ''), kl = await readJson(path.join(dr, f)); if (!Array.isArray(kl)) continue;
    if (!h1BySym.has(sym)) h1BySym.set(sym, new Map());
    const mp = h1BySym.get(sym); for (const r of kl) addH1(mp, +r[0], +r[1], +r[2], +r[3], +r[4]);
  }
}

// Reconstruct EVERY standalone 48h leg opened by `M10 8h tr=2d` (6 tranches, each leg held 48h = 48 1h bars!)
const tStart = Date.UTC(2021, 0, 1), tEnd = Date.UTC(2026, 5, 27, 8);
const syms8 = [...h1BySym.keys()], dfCache = new Map();
function getDF(sym, dm0) {
  const k = `${sym}|${dm0}`; if (dfCache.has(k)) return dfCache.get(k);
  const dm = dayMap.get(sym), fd = fundDay.get(sym), fc = fundCntDay.get(sym), yb = dm?.get(dm0 - DAY);
  if (!yb || yb.qv < 3e6) { dfCache.set(k, null); return null; }
  let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = [];
  for (let i = 22; i >= 1; i--) { const hd = dm0 - i * DAY, b = dm.get(hd); if (!b) continue; cs.push(b.c); const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0; if (i <= 3) { c3 += cv; n3++; } if (i <= 7) { qv7 += b.qv; qn++; } if (i <= 14) { c14 += cv; n14++; } }
  const f1d = fd?.get(dm0 - DAY); if (cs.length < 15 || f1d === undefined) { dfCache.set(k, null); return null; }
  const qAvg = qv7 / Math.max(1, qn); if (qAvg < 25e6) { dfCache.set(k, null); return null; }
  const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
  const o = { qv7: qAvg, rv20: Math.max(0.03, std(rets)), f1d, c3: c3 / Math.max(1, n3), c14: c14 / Math.max(1, n14), cnt1: fc?.get(dm0 - DAY) || 3 };
  dfCache.set(k, o); return o;
}

const legs = []; // every 48h leg from `M10 8h tr=2d`!
const slots = Array.from({ length: 6 }, () => new Set());
for (let t0 = tStart, ti = 0; t0 <= tEnd; t0 += H8, ti++) {
  const dm0 = Math.floor(t0 / DAY) * DAY, pool = [];
  for (const sym of syms8) {
    const df = getDF(sym, dm0); if (!df) continue;
    const hMap = h1BySym.get(sym), b0 = hMap.get(t0); if (!b0) continue;
    const f8p1 = fund8h.get(sym)?.get(t0 - H8) ?? df.f1d / 3;
    const f24Roll = f8p1 + (fund8h.get(sym)?.get(t0 - 2 * H8) ?? df.f1d / 3) + (fund8h.get(sym)?.get(t0 - 3 * H8) ?? df.f1d / 3);
    pool.push({ sym, ...df, ePx: b0[0], f8p1, f24Roll });
  }
  pool.sort((a, b) => b.qv7 - a.qv7); const top = pool.slice(0, 75);
  if (top.length < 10) continue;
  const zA = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
  const zf8 = zA(top.map((x) => x.f8p1)), zf24 = zA(top.map((x) => x.f24Roll)), zc3 = zA(top.map((x) => x.c3)), zc14 = zA(top.map((x) => x.c14));
  for (let i = 0; i < top.length; i++) top[i].sc = -(0.5 * zf8[i] + 0.5 * zf24[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
  const ranked = [...top].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * 0.10)), kb = Math.max(k, Math.floor(ranked.length * 0.20));
  const slot = ti % 6, prev = slots[slot];
  const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym)), longs = [], shorts = [];
  for (const ky of prev) { const [sd, sm] = ky.split(':'); const o = top.find((x) => x.sym === sm); if (!o) continue; if (sd === 'L' && kL.has(sm)) longs.push(o); if (sd === 'S' && kS.has(sm)) shorts.push(o); }
  for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym)) longs.push(x); }
  for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym)) shorts.push(x); }
  const nxt = new Set();
  for (const x of longs) nxt.add(`L:${x.sym}`);
  for (const x of shorts) nxt.add(`S:${x.sym}`);
  slots[slot] = nxt;

  // Record every FRESH entry (not already held in this slot) OR every 48h slot-holding leg with its exact 48 1h bars!
  const fVals = top.map((x) => x.f24Roll).sort((a, b) => a - b);
  const fSpread = mean(fVals.slice(-Math.ceil(fVals.length * 0.15))) - mean(fVals.slice(0, Math.ceil(fVals.length * 0.15)));
  const rec = (x, side) => {
    const hMap = h1BySym.get(x.sym), fMap = fund1h.get(x.sym), ePx = x.ePx;
    let mfe = 0, mae = 0, cf = 0, cEnd = ePx, mfeH = 0, maeH = 0, flipH = -1, rAt8 = null, rAt16 = null, rAt24 = null, rAt32 = null, rAt40 = null;
    for (let h = 0; h < 48; h++) {
      const ts = t0 + h * HOUR, b = hMap.get(ts);
      if (!b) continue;
      cf += fMap?.get(ts) || 0;
      const fav = side === 1 ? (b[1] - ePx) / ePx : (ePx - b[2]) / ePx;
      const adv = side === 1 ? (b[2] - ePx) / ePx : (ePx - b[1]) / ePx;
      if (fav > mfe) { mfe = fav; mfeH = h + 1; }
      if (adv < mae) { mae = adv; maeH = h + 1; }
      if (flipH < 0 && h >= 8 && h % 8 === 0) {
        const recentF = fMap?.get(ts - 8 * HOUR) || 0;
        if (side === 1 && recentF > 0.0002) flipH = h;
        if (side === -1 && recentF < -0.0002) flipH = h;
      }
      cEnd = b[3];
      const cr = side * (b[3] - ePx) / ePx;
      if (h === 7) rAt8 = cr - side * cf;
      if (h === 15) rAt16 = cr - side * cf;
      if (h === 23) rAt24 = cr - side * cf;
      if (h === 31) rAt32 = cr - side * cf;
      if (h === 39) rAt40 = cr - side * cf;
    }
    const pxR = side * (cEnd - ePx) / ePx, fR = -side * cf, netR = pxR + fR - 0.0014;
    legs.push({ t0, sym: x.sym, side, isNew: !prev.has(`${side === 1 ? 'L' : 'S'}:${x.sym}`), sc: x.sc, rv20: x.rv20, qv7: x.qv7, cnt1: x.cnt1, fSpread, f8p1: x.f8p1, pxR, fR, netR, mfe, mae, mfeH, maeH, flipH, rAt8, rAt16, rAt24, rAt32, rAt40 });
  };
  for (const x of longs) rec(x, 1);
  for (const x of shorts) rec(x, -1);
}

console.log(`\n=== AUTOPSY 2: \`M10 8h tr=2d\` TRUE \`1h\` OHLC LEG AUTOPSY (n=${legs.length} 48h slot-legs, 7bp/side = 14bp RT) ===`);
for (const [lbl, sub] of [['ALL LEGS', legs], ['LONG LEGS', legs.filter((x) => x.side === 1)], ['SHORT LEGS', legs.filter((x) => x.side === -1)], ['FRESH ENTRIES ONLY', legs.filter((x) => x.isNew)], ['HELD CONTINUATIONS', legs.filter((x) => !x.isNew)]]) {
  const nrs = sub.map((x) => x.netR), mfes = sub.map((x) => x.mfe), maes = sub.map((x) => x.mae);
  const wr = sub.filter((x) => x.netR > 0).length / Math.max(1, sub.length) * 100;
  console.log(`  ${lbl.padEnd(20)} n=${String(sub.length).padStart(6)} | WR:${wr.toFixed(1)}% | net:${(mean(nrs) * 10000).toFixed(1).padStart(5)}bp (px:${(mean(sub.map((x) => x.pxR)) * 10000).toFixed(1).padStart(5)} fd:${(mean(sub.map((x) => x.fR)) * 10000).toFixed(1).padStart(5)}) | MFE med/p90:${(pct(mfes, 0.5) * 100).toFixed(1)}/${(pct(mfes, 0.9) * 100).toFixed(1)}% | MAE p10/p05/p01:${(pct(maes, 0.1) * 100).toFixed(1)}/${(pct(maes, 0.05) * 100).toFixed(1)}/${(pct(maes, 0.01) * 100).toFixed(1)}% | min:${(Math.min(...maes) * 100).toFixed(0)}%`);
}

console.log('\n  --- CONDITIONAL REMAINING DRIFT `E[netR_48h - r_t]` (THE TRUE TP/SL TEST!) ---');
for (const sideLbl of [['LONG', 1], ['SHORT', -1]]) {
  const sub = legs.filter((x) => x.side === sideLbl[1]);
  console.log(`  [${sideLbl[0]}] at h=16h (rAt16):`);
  for (const [bLbl, fn] of [
    ['r16 < -15%', (x) => x.rAt16 < -0.15],
    ['-15%..-8%', (x) => x.rAt16 >= -0.15 && x.rAt16 < -0.08],
    ['-8%..-3%', (x) => x.rAt16 >= -0.08 && x.rAt16 < -0.03],
    ['-3%..+3%', (x) => x.rAt16 >= -0.03 && x.rAt16 <= 0.03],
    ['+3%..+8%', (x) => x.rAt16 > 0.03 && x.rAt16 <= 0.08],
    ['+8%..+15%', (x) => x.rAt16 > 0.08 && x.rAt16 <= 0.15],
    ['+15%..+25%', (x) => x.rAt16 > 0.15 && x.rAt16 <= 0.25],
    ['r16 > +25%', (x) => x.rAt16 > 0.25],
  ]) {
    const f = sub.filter((x) => x.rAt16 !== null && fn(x));
    const rem = f.map((x) => x.netR + 0.0014 - x.rAt16);
    if (f.length >= 20) console.log(`    ${bLbl.padEnd(13)} n=${String(f.length).padStart(5)} | E[rem 16->48h]=${(mean(rem) * 10000).toFixed(1).padStart(6)}bp | WR_rem=${(rem.filter((r) => r > 0).length / rem.length * 100).toFixed(1)}%`);
  }
}

console.log('\n  --- CONDITIONAL BY `rv20`, `qv7`, `INTERVAL (8h vs 4h/1h)`, `fSpread`, `FUNDING FLIP` ---');
for (const [grp, buckets] of [
  ['rv20', [['<4%', (x) => x.rv20 < 0.04], ['4-6%', (x) => x.rv20 >= 0.04 && x.rv20 < 0.06], ['6-9%', (x) => x.rv20 >= 0.06 && x.rv20 < 0.09], ['>=9%', (x) => x.rv20 >= 0.09]]],
  ['qv7', [['25-50M', (x) => x.qv7 < 50e6], ['50-150M', (x) => x.qv7 >= 50e6 && x.qv7 < 150e6], ['150-500M', (x) => x.qv7 >= 150e6 && x.qv7 < 500e6], ['>=500M', (x) => x.qv7 >= 500e6]]],
  ['interval', [['8h (cnt<=3)', (x) => x.cnt1 <= 3], ['4h/1h (cnt>3)', (x) => x.cnt1 > 3]]],
  ['fSpread', [['<4bp/d', (x) => x.fSpread < 0.0004], ['4-10bp', (x) => x.fSpread >= 0.0004 && x.fSpread < 0.0010], ['10-20bp', (x) => x.fSpread >= 0.0010 && x.fSpread < 0.0020], ['>=20bp/d', (x) => x.fSpread >= 0.0020]]],
  ['fundFlip', [['NO flip', (x) => x.flipH < 0], ['FLIPPED h8-32', (x) => x.flipH >= 0]]],
]) {
  console.log(`  [${grp}]:`);
  for (const [bl, fn] of buckets) {
    const f = legs.filter(fn); if (!f.length) continue;
    const net = mean(f.map((x) => x.netR)) * 10000, px = mean(f.map((x) => x.pxR)) * 10000, fd = mean(f.map((x) => x.fR)) * 10000;
    console.log(`    ${bl.padEnd(14)} n=${String(f.length).padStart(6)} | net=${net.toFixed(1).padStart(5)}bp (px=${px.toFixed(1).padStart(5)}, fd=${fd.toFixed(1).padStart(5)}) | MAE_p05=${(pct(f.map((x) => x.mae), 0.05) * 100).toFixed(1)}%`);
  }
}

console.log('\n  --- CONDITIONAL `M10` `pxR` BY `LONG` `f8p1` & `SHORT` `f8p1` (WHERE IS CARRY vs TRAP?) ---');
for (const side of [1, -1]) {
  const sub = legs.filter((x) => x.side === side);
  const f = (lo, hi) => sub.filter((x) => x.f8p1 >= lo && x.f8p1 < hi);
  console.log(`  [${side === 1 ? 'LONG' : 'SHORT'} by prior f8h]:`);
  for (const [lbl, lo, hi] of [['<-20bp', -1, -0.002], ['-20..-5bp', -0.002, -0.0005], ['-5..0bp', -0.0005, 0], ['0..+5bp', 0, 0.0005], ['+5..+20bp', 0.0005, 0.002], ['>=+20bp', 0.002, 1]]) {
    const s = f(lo, hi); if (s.length < 30) continue;
    console.log(`    ${lbl.padEnd(11)} n=${String(s.length).padStart(5)} | net=${(mean(s.map((x) => x.netR)) * 10000).toFixed(1).padStart(6)}bp (px=${(mean(s.map((x) => x.pxR)) * 10000).toFixed(1).padStart(6)}, fd=${(mean(s.map((x) => x.fR)) * 10000).toFixed(1).padStart(6)}) | WR=${(s.filter((x) => x.netR > 0).length / s.length * 100).toFixed(1)}%`);
  }
}

// 4. Autopsy `M10` WORST-15 single 48h legs (EXACT intrabar MAE & outcome!)
console.log('\n  --- TOP-15 WORST 48h `M10` LEGS (exact `1h` bars) ---');
for (const x of [...legs].sort((a, b) => a.netR - b.netR).slice(0, 15)) {
  console.log(`    ${new Date(x.t0).toISOString().slice(0, 13)} ${x.side === 1 ? 'L' : 'S'} ${x.sym.padEnd(13)} net=${(x.netR * 100).toFixed(1)}% (px=${(x.pxR * 100).toFixed(1)}% fd=${(x.fR * 100).toFixed(1)}%) MAE=${(x.mae * 100).toFixed(1)}%@${x.maeH}h MFE=${(x.mfe * 100).toFixed(1)}% rv=${(x.rv20 * 100).toFixed(1)}% cnt=${x.cnt1}`);
}

// 5. AUTOPSY `Wallet A` (`FS`, `CAP`, `SS_INV`) — MFE, MAE, GIVEBACK, `slDist`, CONDITIONAL DRIFT!
console.log('\n=== AUTOPSY 3: `WALLET A` (`FS / CAP / SS_INV`) `5.5Y` TRADE-BY-TRADE TP/SL FOUNDATION AUTOPSY ===');
async function extractFromLd(ld, btcM) {
  const fC = new Map(), gC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
  const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0), brAt = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50), trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 48; k < kl.length - 74; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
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
      let q = fi + 1, cf = 0, mfe = 0, mae = 0, ex48 = null, ex72 = null; const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav;
        const adv = isS ? (ePx - h) / ePx * 100 : (l - ePx) / ePx * 100; if (adv < mae) mae = adv;
        const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) : Math.min(sl, o), pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100; if (!ex48) ex48 = { pxR, fAcc, bts, re: 'S', mfe, mae }; ex72 = { pxR, fAcc, bts, re: 'S', mfe, mae }; break; }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T', mfe, mae }; ex72 = { pxR: 100, fAcc, bts, re: 'T', mfe, mae }; break; }
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100;
        snaps.push([f, curR, mfe, mae, fAcc, (isS ? (sl - c) : (c - sl)) / ePx * 100]);
        if (f === 48) ex48 = { pxR: curR, fAcc, bts, re: 'E', mfe, mae };
        if (f === 72) ex72 = { pxR: curR, fAcc, bts, re: 'E', mfe, mae };
      }
      if (!ex48) continue;
      trs.push({ sym, ts, code, slDist: dist / ePx * 100, atrPct: atr / cl * 50, fl: flAt(ts), br: brAt(ts), chg, fr, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs;
}
const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
const syms21 = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();
const ld21 = []; for (let i = 0; i < syms21.length; i += 25) { const ch = await Promise.all(syms21.slice(i, i + 25).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 180 && Array.isArray(fl) ? { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) } : null; })); for (const c of ch) if (c) ld21.push(c); }
const wa21 = await extractFromLd(ld21, new Map((ld21.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]])));
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  const sub = wa21.filter((t) => t.code === code);
  const net48 = sub.map((t) => t.ex48.pxR + t.ex48.fAcc - 0.12);
  const mfes = sub.map((t) => t.ex48.mfe), maes = sub.map((t) => t.ex48.mae);
  const slHit = sub.filter((t) => t.ex48.re === 'S').length / Math.max(1, sub.length) * 100;
  const tpHit = sub.filter((t) => t.ex48.re === 'T').length / Math.max(1, sub.length) * 100;
  const giveback = sub.map((t) => t.ex48.mfe - (t.ex48.pxR + t.ex48.fAcc));
  console.log(`\n  [21–24 1h] ${code} n=${sub.length} | avg=${mean(net48).toFixed(2)}% (px=${mean(sub.map((t) => t.ex48.pxR)).toFixed(2)}%, fd=${mean(sub.map((t) => t.ex48.fAcc)).toFixed(2)}%) | WR=${(net48.filter((x) => x > 0).length / sub.length * 100).toFixed(1)}% | SL=${slHit.toFixed(1)}% TP=${tpHit.toFixed(1)}% | MFE med/p90=${pct(mfes, 0.5).toFixed(1)}/${pct(mfes, 0.9).toFixed(1)}% | Giveback med/mean=${pct(giveback, 0.5).toFixed(1)}/${mean(giveback).toFixed(1)}% | MAE p10=${pct(maes, 0.1).toFixed(1)}%`);
  // Check SL hit rate & avg return by slDist bucket!
  for (const [bl, lo, hi] of [['sl<10%', 0, 10], ['10-15%', 10, 15], ['15-25%', 15, 25], ['25-35%', 25, 35], ['>=35%', 35, 100]]) {
    const b = sub.filter((t) => t.slDist >= lo && t.slDist < hi); if (b.length < 10) continue;
    const bn = b.map((t) => t.ex48.pxR + t.ex48.fAcc - 0.12);
    console.log(`    slDist ${bl.padEnd(7)} n=${String(b.length).padStart(4)} | avg=${mean(bn).toFixed(2)}% | WR=${(bn.filter((x) => x > 0).length / b.length * 100).toFixed(0)}% | SL=${(b.filter((t) => t.ex48.re === 'S').length / b.length * 100).toFixed(1)}% | MFE_p90=${pct(b.map((t) => t.ex48.mfe), 0.9).toFixed(1)}%`);
  }
  // Check remaining drift by MFE reached before hour 24!
  const reach = (m) => { const b = sub.filter((t) => { const sn = t.snaps.find((s) => s[0] === 24); return sn && sn[2] >= m; }); if (b.length < 15) return; const rem = b.map((t) => { const sn = t.snaps.find((s) => s[0] === 24); return (t.ex48.pxR + t.ex48.fAcc) - (sn[1] + sn[4]); }); console.log(`    after MFE>=${String(m).padStart(2)}% @24h (n=${String(b.length).padStart(3)}): E[rem 24->48h]=${mean(rem).toFixed(2)}%, avg_end=${mean(b.map((t) => t.ex48.pxR + t.ex48.fAcc - 0.12)).toFixed(2)}%`); };
  for (const m of [10, 20, 30, 50]) reach(m);
  // Check remaining drift 48h -> 72h!
  const e48 = sub.filter((t) => t.ex48.re === 'E');
  console.log(`    48h->72h (ALL open n=${e48.length}): E[72-48]=${mean(e48.map((t) => (t.ex72.pxR + t.ex72.fAcc) - (t.ex48.pxR + t.ex48.fAcc))).toFixed(2)}% | if r48>0 (n=${e48.filter((t) => t.ex48.pxR > 0).length}): ${mean(e48.filter((t) => t.ex48.pxR > 0).map((t) => (t.ex72.pxR + t.ex72.fAcc) - (t.ex48.pxR + t.ex48.fAcc))).toFixed(2)}% | if r48<=0 (n=${e48.filter((t) => t.ex48.pxR <= 0).length}): ${mean(e48.filter((t) => t.ex48.pxR <= 0).map((t) => (t.ex72.pxR + t.ex72.fAcc) - (t.ex48.pxR + t.ex48.fAcc))).toFixed(2)}%`);
}

// Check 18M 1m real funding/fee sanity!
console.log(`\n  [18M 1m raw18 sanity] n=${raw18.length} | avg ex48[0]=${mean(raw18.map((t) => t.ex48[0])).toFixed(2)}% | snap[0] len=${raw18[0].snaps[0].length} | avg fAcc@last=${mean(raw18.map((t) => t.snaps.length ? t.snaps[t.snaps.length - 1][14] : 0)).toFixed(3)}%`);
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  const sub = raw18.filter((t) => t.code === code);
  console.log(`    18M 1m ${code.padEnd(18)} n=${String(sub.length).padStart(4)} | avg ex48=${mean(sub.map((t) => t.ex48[0])).toFixed(2)}% | avg fAcc@end=${mean(sub.map((t) => t.snaps.length ? t.snaps[t.snaps.length - 1][14] : 0)).toFixed(3)}% | SL%=${(sub.filter((t) => t.ex48[2] === 'S').length / Math.max(1, sub.length) * 100).toFixed(1)}%`);
}
