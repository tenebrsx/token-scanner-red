/**
 * PHASE 138 — RUTHLESS DESTROYER AUDIT OF `8H` (`00Z / 08Z / 16Z`) `FC_M5` & `FC_M10`
 *             **CONTINUOUS, UNBROKEN `5.5 YEARS` (`2021-01-01 → 2026-06-29`, `6,018` `8h` bars!)**
 *
 * Isolates & tries to KILL every claim from `phase137`:
 *   1. `24h` vs `8h` decomposition across `trDays = 1, 2, 3, 4, 5, 7` (is edge from `8h` OR from `tr=2d`?!)
 *   2. Exact fee/impact torture: `3bp MKR`, `5bp blend`, `7bp taker`, `14bp (2x)`, `21bp (3x)`, `AC $100k / $1M`!
 *   3. Exact settlement-timing torture: `miss 0% / 10% / 25% / 50%`, `extra 8h lag (f8p2!)`, `strictly +1h entry (01Z/09Z/17Z)`!
 *   4. Concentration torture: `EX-TOP-5`, `EX-TOP-10`, `EX-ALPACA/BNB`!
 *   5. `q = 0.10` (`M10`) vs `q = 0.15` (`M5`), `spreadScale <= 1x`, `4h/1h` accel-interval tilt, & `5000`-path paired bootstrap vs `24h tr=5`!
 *   6. Fused `100%` standalone `Wallet A` (`0% V5`) on `2021–2024` + `2025-H1` + `2025-H2/2026-H1` (`5.5Y`, `<= 1.0000×`)!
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
function dsr(rs, M = 1200) {
  const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 };
  const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649;
  const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); };
  const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E)));
  return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 };
}

function toDaily(rs8, times) {
  const mp = new Map();
  for (let i = 0; i < rs8.length; i++) {
    const d = new Date(times[i]).toISOString().slice(0, 10);
    mp.set(d, (1 + (mp.get(d) || 0)) * (1 + rs8[i]) - 1);
  }
  const ds = [...mp.keys()].sort();
  return { ds, rs: ds.map((d) => mp.get(d)) };
}

function statsD(rs, ds) {
  let e = 10000, pk = 10000, dd = 0;
  for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100;
  const { sr, dsr: dv } = dsr(rs, 1200);
  const wD = (Math.min(...rs) * 100).toFixed(1) + '%';
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => {
    let x = 1; for (let i = 0; i < ds.length; i++) if (ds[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]);
    return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`;
  }).join(' ');
  return { e, cagr, dd, sr, cal: dd > 0 ? cagr / dd : 0, dv, wD, yr };
}

// 1. Load pure mega_7y 1d + exact funding timestamps (variable 8h/4h/1h!)
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayMap = new Map(), fund8h = new Map(), fundDay = new Map(), fundCntDay = new Map();
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  const dm = new Map(); for (const r of arr) dm.set(+r[0], { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 });
  dayMap.set(sym, dm);
  const rf = await readJson(path.join(FUND, f)); const f8 = new Map(), fd = new Map(), fc = new Map(), seen = new Set();
  if (Array.isArray(rf)) for (const e of rf) {
    const ts = +e[0], r = +e[1]; if (!(ts > 0) || !Number.isFinite(r) || seen.has(ts)) continue; seen.add(ts);
    const b8 = Math.floor(ts / H8) * H8, bd = Math.floor(ts / DAY) * DAY;
    f8.set(b8, (f8.get(b8) || 0) + r); fd.set(bd, (fd.get(bd) || 0) + r); fc.set(bd, (fc.get(bd) || 0) + 1);
  }
  fund8h.set(sym, f8); fundDay.set(sym, fd); fundCntDay.set(sym, fc);
}

// 2. Build continuous 5.5Y 8h price blocks (2021-01-01 → 2026-06-29), including +1h open (o1) for delay torture!
const b8BySym = new Map();
function addBar(mp, ts, o, c) {
  if (!(ts > 0 && o > 0 && c > 0)) return;
  const bk = Math.floor(ts / H8) * H8, hrOff = Math.floor((ts - bk) / HOUR);
  let ex = mp.get(bk);
  if (!ex) { ex = { o, c, t0: ts, t1: ts, o1: null }; mp.set(bk, ex); }
  else { if (ts < ex.t0) { ex.t0 = ts; ex.o = o; } if (ts >= ex.t1) { ex.t1 = ts; ex.c = c; } }
  if (hrOff === 1 && ex.o1 === null) ex.o1 = o;
}

// 2021–2024 (1h)
const d21 = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
for (const f of (await fs.readdir(d21)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
  const sym = f.replace('.json', ''), kl = await readJson(path.join(d21, f)); if (!Array.isArray(kl)) continue;
  if (!b8BySym.has(sym)) b8BySym.set(sym, new Map());
  const mp = b8BySym.get(sym); for (const r of kl) addBar(mp, +r[0], +r[1], +r[4]);
}
// 2025-H1 (zips, 15m)
const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
const zList = [];
for (const { dir, months } of ZIPS) for (const f of await fs.readdir(dir)) {
  const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f);
  if (m && months.includes(m[2]) && dayMap.has(m[1])) zList.push({ sym: m[1], fp: path.join(dir, f) });
}
for (let i = 0; i < zList.length; i += 24) {
  await Promise.all(zList.slice(i, i + 24).map(async ({ sym, fp }) => {
    const csv = await unzipCsv(fp); if (!csv) return;
    if (!b8BySym.has(sym)) b8BySym.set(sym, new Map());
    const mp = b8BySym.get(sym);
    for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','); addBar(mp, +p[0], +p[1], +p[4]); }
  }));
}
// 2025-H2 + 2026-H1 (15m)
for (const sub of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m']) {
  const dr = path.join(CACHE, sub);
  for (const f of (await fs.readdir(dr)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) {
    const sym = f.replace('.json', ''), kl = await readJson(path.join(dr, f)); if (!Array.isArray(kl)) continue;
    if (!b8BySym.has(sym)) b8BySym.set(sym, new Map());
    const mp = b8BySym.get(sym); for (const r of kl) addBar(mp, +r[0], +r[1], +r[4]);
  }
}

const tStart = Date.UTC(2021, 0, 1), tEnd = Date.UTC(2026, 5, 29, 8);
const times = []; for (let t = tStart; t <= tEnd; t += H8) times.push(t);
const syms = [...b8BySym.keys()];
console.log(`Loaded CONTINUOUS 5.5Y: ${syms.length} syms, ${times.length} 8h bars (${new Date(tStart).toISOString().slice(0, 10)} -> ${new Date(tEnd).toISOString().slice(0, 10)})`);

// Check coverage per year
for (const y of [2021, 2022, 2023, 2024, 2025, 2026]) {
  const tMid = Date.UTC(y, 3, 1); let cnt = 0; for (const s of syms) if (b8BySym.get(s).has(tMid)) cnt++;
  console.log(`  coverage ${y}-04-01: ${cnt} syms`);
}

// Daily strictly causal feature cache (prior completed UTC days only!)
const dailyFeatCache = new Map();
function getDailyFeat(sym, dayMs) {
  const k = `${sym}|${dayMs}`; if (dailyFeatCache.has(k)) return dailyFeatCache.get(k);
  const dm = dayMap.get(sym), fd = fundDay.get(sym), fc = fundCntDay.get(sym);
  const yb = dm?.get(dayMs - DAY); if (!yb || yb.qv < 3e6) { dailyFeatCache.set(k, null); return null; }
  let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = [];
  for (let i = 22; i >= 1; i--) {
    const hd = dayMs - i * DAY, b = dm.get(hd); if (!b) continue; cs.push(b.c);
    const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0;
    if (i <= 3) { c3 += cv; n3++; } if (i <= 7) { qv7 += b.qv; qn++; } if (i <= 14) { c14 += cv; n14++; }
  }
  const f1d = fd?.get(dayMs - DAY); if (cs.length < 15 || f1d === undefined) { dailyFeatCache.set(k, null); return null; }
  const qAvg = qv7 / Math.max(1, qn); if (qAvg < 25e6) { dailyFeatCache.set(k, null); return null; }
  const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
  const out = { qv7: qAvg, rv20: Math.max(0.03, std(rets)), f1d, c3: c3 / Math.max(1, n3), c14: c14 / Math.max(1, n14), isAccel: (fc?.get(dayMs - DAY) || 3) > 3 };
  dailyFeatCache.set(k, out); return out;
}

// Precompute 8h universes (strictly causal t < t0!)
const univs = times.map((t0) => {
  const dayMs = Math.floor(t0 / DAY) * DAY, pool = [];
  for (const sym of syms) {
    const df = getDailyFeat(sym, dayMs); if (!df) continue;
    const mp = b8BySym.get(sym), curB = mp.get(t0), nxtB = mp.get(t0 + H8);
    if (!curB || !(curB.o > 0)) continue;
    const exPx = nxtB && nxtB.o > 0 ? nxtB.o : curB.c;
    const ret8 = clamp((exPx - curB.o) / curB.o, -0.35, 0.60);
    // +1h delayed execution return (entering at 01Z/09Z/17Z, exiting next +1h!)
    const en1 = curB.o1 || curB.o, ex1 = nxtB?.o1 || exPx;
    const ret8_1h = clamp((ex1 - en1) / en1, -0.35, 0.60);
    const fNow = fund8h.get(sym)?.get(t0) || 0;
    const f8p1 = fund8h.get(sym)?.get(t0 - H8) ?? df.f1d / 3;
    const f8p2 = fund8h.get(sym)?.get(t0 - 2 * H8) ?? df.f1d / 3;
    const f8p3 = fund8h.get(sym)?.get(t0 - 3 * H8) ?? df.f1d / 3;
    const f24Roll = f8p1 + f8p2 + f8p3;
    const f24Lag1 = f8p2 + f8p3 + (fund8h.get(sym)?.get(t0 - 4 * H8) ?? df.f1d / 3);
    pool.push({ sym, ...df, ret8, ret8_1h, fNow, f8p1, f8p2, f24Roll, f24Lag1 });
  }
  pool.sort((a, b) => b.qv7 - a.qv7);
  const top = pool.slice(0, 75);
  const zArr = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
  const zf1d = zArr(top.map((x) => x.f1d)), zf24 = zArr(top.map((x) => x.f24Roll)), zf8 = zArr(top.map((x) => x.f8p1));
  const zf8L = zArr(top.map((x) => x.f8p2)), zf24L = zArr(top.map((x) => x.f24Lag1));
  const zc3 = zArr(top.map((x) => x.c3)), zc14 = zArr(top.map((x) => x.c14));
  for (let i = 0; i < top.length; i++) {
    top[i].m5_d = -(zf1d[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
    top[i].m5_f24 = -(zf24[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
    top[i].m5_f8_50 = -(0.50 * zf8[i] + 0.50 * zf24[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
    top[i].m5_f8_75 = -(0.75 * zf8[i] + 0.25 * zf24[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
    top[i].m5_f8_100 = -(zf8[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
    top[i].m5_f8_lag = -(0.50 * zf8L[i] + 0.50 * zf24L[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
    top[i].m5_f8_accel = top[i].m5_f8_50 * (top[i].isAccel ? 1.25 : 1.0);
  }
  const fVals = top.map((x) => x.f24Roll).sort((a, b) => a - b);
  const fSpread = fVals.length >= 10 ? mean(fVals.slice(-Math.ceil(fVals.length * 0.15))) - mean(fVals.slice(0, Math.ceil(fVals.length * 0.15))) : 0;
  return { hour: new Date(t0).getUTCHours(), fSpread, top, map: new Map(top.map((x) => [x.sym, x])) };
});

function runSim(scoreKey, { mode = '8h', trDays = 2, q = 0.15, bufQ = 0.25, fee = 0.0007, convPow = 0.5, startEq = 10000, acCoef = 0, missFrac = 0, delay1h = false, dropSyms = null, spreadScale = false } = {}) {
  const nSlots = mode === '24h' ? trDays : trDays * 3;
  const slots = Array.from({ length: nSlots }, () => new Map());
  const rs8 = [], symPnl = new Map(); let eq = startEq, sumTo = 0;
  for (let ti = 0; ti < univs.length; ti++) {
    const { hour, fSpread, top, map } = univs[ti];
    const sc = spreadScale ? clamp(fSpread / 0.0012, 0.5, 1.0) : 1.0;
    const cand = dropSyms ? top.filter((x) => !dropSyms.has(x.sym)) : top;
    let to = 0, imp = 0;
    if (mode === '8h' || hour === 0) {
      const slot = mode === '24h' ? Math.floor(ti / 3) % nSlots : ti % nSlots;
      const prev = slots[slot], nxt = new Map();
      if (cand.length >= 10) {
        const ranked = [...cand].sort((a, b) => b[scoreKey] - a[scoreKey]);
        const k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
        const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
        const longs = [], shorts = [];
        for (const p of prev.values()) { const o = cand.find((x) => x.sym === p.sym); if (!o) continue; if (p.side === 1 && kL.has(p.sym)) longs.push(o); if (p.side === -1 && kS.has(p.sym)) shorts.push(o); }
        for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym)) longs.push(x); }
        for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym)) shorts.push(x); }
        const wtOf = (x) => (convPow > 0 ? Math.max(0.25, Math.abs(x[scoreKey])) ** convPow : 1) / x.rv20;
        const lS = longs.reduce((s, x) => s + wtOf(x), 0), sS = shorts.reduce((s, x) => s + wtOf(x), 0);
        for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (0.5 / nSlots) * (wtOf(x) / lS), qv7: x.qv7, rv20: x.rv20 });
        for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (0.5 / nSlots) * (wtOf(x) / sS), qv7: x.qv7, rv20: x.rv20 });
        for (const [k2, v] of nxt) { const dw = Math.abs(v.w - (prev.get(k2)?.w || 0)); to += dw; if (acCoef > 0 && dw > 0) imp += dw * acCoef * v.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, v.qv7)); }
        for (const [k2, v] of prev) if (!nxt.has(k2)) { to += v.w; if (acCoef > 0) imp += v.w * acCoef * v.rv20 * Math.sqrt((v.w * eq) / Math.max(1e6, v.qv7)); }
        slots[slot] = nxt;
      }
    }
    sumTo += to;
    let r8 = -to * fee * sc - imp * sc;
    for (let s = 0; s < nSlots; s++) for (const p of slots[s].values()) {
      const x = map.get(p.sym); if (!x) continue;
      const rx = delay1h ? x.ret8_1h : x.ret8;
      // Delay1h enters AFTER the current 8h block's opening settlement (approximated as losing 100% of rebal-block funding on traded slice, or missFrac across all!)
      const fPay = x.fNow * (1 - missFrac);
      const c = sc * p.w * (p.side * rx - p.side * fPay);
      r8 += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c);
    }
    eq *= Math.max(0.01, 1 + r8);
    rs8.push(r8);
  }
  const { ds, rs } = toDaily(rs8, times);
  return { rs, ds, symPnl, toD: (sumTo / univs.length) * 3 };
}

function pr(lbl, res) {
  const s = statsD(res.rs, res.ds);
  console.log(`  ${lbl.padEnd(36)} | TO:${(res.toD * 100).toFixed(0).padStart(3)}% | $${s.e.toFixed(0).padStart(7)} | ${s.cagr.toFixed(0).padStart(3)}% | DD${s.dd.toFixed(1).padStart(4)}% | SR${s.sr.toFixed(2).padStart(5)} | Cal${s.cal.toFixed(2).padStart(5)} | DSR${s.dv.toFixed(0).padStart(3)}% wD:${s.wD.padStart(6)} | ${s.yr}`);
}

console.log('\n=== PHASE 138A: DECOMPOSE `24h` vs `8h` ACROSS `trDays = 1, 2, 3, 4, 5, 7` (`7 bp` taker, **100% UNCAPPED**) ===');
for (const tr of [1, 2, 3, 4, 5, 7]) pr(`24h M5 tr=${tr}d (7bp)`, runSim('m5_d', { mode: '24h', trDays: tr }));
console.log('  ------------------------------------');
for (const tr of [1, 2, 3, 4, 5, 7]) pr(`8h  M5(f8+f24) tr=${tr}d (7bp)`, runSim('m5_f8_50', { mode: '8h', trDays: tr }));

console.log('\n=== PHASE 138B: `f8` WEIGHT & `FC_M10` (`q=0.10`) & `ACCEL-INTERVAL` & `spreadScale` (`tr=2d`, `7 bp`) ===');
const r24Ref = runSim('m5_d', { mode: '24h', trDays: 5 });
const r8_2d = runSim('m5_f8_50', { mode: '8h', trDays: 2 });
pr('M5  8h tr=2d w_f8=0.00 (f24)', runSim('m5_f24', { mode: '8h', trDays: 2 }));
pr('M5  8h tr=2d w_f8=0.50 (f8+f24)', r8_2d);
pr('M5  8h tr=2d w_f8=0.75', runSim('m5_f8_75', { mode: '8h', trDays: 2 }));
pr('M5  8h tr=2d w_f8=1.00 (f8 only)', runSim('m5_f8_100', { mode: '8h', trDays: 2 }));
pr('M5  8h tr=2d + accel 1.25x tilt', runSim('m5_f8_accel', { mode: '8h', trDays: 2 }));
pr('M5  8h tr=2d + spreadScale <= 1x', runSim('m5_f8_50', { mode: '8h', trDays: 2, spreadScale: true }));
pr('M10 8h tr=2d (q=0.10, b=0.20)', runSim('m5_f8_50', { mode: '8h', trDays: 2, q: 0.10, bufQ: 0.20 }));
pr('M10 8h tr=3d (q=0.10, b=0.20)', runSim('m5_f8_50', { mode: '8h', trDays: 3, q: 0.10, bufQ: 0.20 }));
pr('M10 8h tr=2d + spreadScale <= 1x', runSim('m5_f8_50', { mode: '8h', trDays: 2, q: 0.10, bufQ: 0.20, spreadScale: true }));
pr('M10 24h tr=5d REF (q=0.10)', runSim('m5_d', { mode: '24h', trDays: 5, q: 0.10, bufQ: 0.20 }));

console.log('\n=== PHASE 138C: RUTHLESS DESTROYER TORTURE OF `M5 8h tr=2d` (`5.5Y`, **100% UNCAPPED**) ===');
pr('3bp MAKER blend', runSim('m5_f8_50', { mode: '8h', trDays: 2, fee: 0.0003 }));
pr('5bp 50/50 MKR/TKR', runSim('m5_f8_50', { mode: '8h', trDays: 2, fee: 0.0005 }));
pr('7bp BASE TAKER', r8_2d);
pr('14bp (2x FEE!)', runSim('m5_f8_50', { mode: '8h', trDays: 2, fee: 0.0014 }));
pr('21bp (3x FEE!)', runSim('m5_f8_50', { mode: '8h', trDays: 2, fee: 0.0021 }));
pr('AC impact ($100k start!)', runSim('m5_f8_50', { mode: '8h', trDays: 2, startEq: 100000, acCoef: 0.7 }));
pr('AC impact ($1M start!)', runSim('m5_f8_50', { mode: '8h', trDays: 2, startEq: 1000000, acCoef: 0.7 }));
pr('EXTRA 8h SIGNAL LAG (f8p2!)', runSim('m5_f8_lag', { mode: '8h', trDays: 2 }));
pr('+1h LATE ENTRY (01Z/09Z/17Z!)', runSim('m5_f8_50', { mode: '8h', trDays: 2, delay1h: true }));
pr('MISS 10% OF FUNDING', runSim('m5_f8_50', { mode: '8h', trDays: 2, missFrac: 0.10 }));
pr('MISS 25% OF FUNDING', runSim('m5_f8_50', { mode: '8h', trDays: 2, missFrac: 0.25 }));
pr('MISS 50% OF FUNDING', runSim('m5_f8_50', { mode: '8h', trDays: 2, missFrac: 0.50 }));
const topAll = [...r8_2d.symPnl.entries()].sort((a, b) => b[1] - a[1]);
console.log('  Top-10 coins:', topAll.slice(0, 10).map(([s, v]) => `${s}(+${(v * 100).toFixed(0)}%)`).join(', '));
pr('EX-ALPACA & EX-BNB', runSim('m5_f8_50', { mode: '8h', trDays: 2, dropSyms: new Set(['ALPACAUSDT', 'BNBUSDT']) }));
pr('EX-TOP-5 COINS', runSim('m5_f8_50', { mode: '8h', trDays: 2, dropSyms: new Set(topAll.slice(0, 5).map((x) => x[0])) }));
pr('EX-TOP-10 COINS!!', runSim('m5_f8_50', { mode: '8h', trDays: 2, dropSyms: new Set(topAll.slice(0, 10).map((x) => x[0])) }));
// Compare M5 24h tr=2d EX-TOP-10 vs M5 8h tr=2d EX-TOP-10!
const r24_2d = runSim('m5_d', { mode: '24h', trDays: 2 });
const top24 = [...r24_2d.symPnl.entries()].sort((a, b) => b[1] - a[1]);
pr('REF 24h tr=5d EX-TOP-10', runSim('m5_d', { mode: '24h', trDays: 5, dropSyms: new Set([...r24Ref.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0])) }));
pr('REF 24h tr=2d EX-TOP-10', runSim('m5_d', { mode: '24h', trDays: 2, dropSyms: new Set(top24.slice(0, 10).map((x) => x[0])) }));

// 5,000-path circular block-bootstrap (block=14d) comparing 8h tr=2d vs 24h tr=5d AND vs 24h tr=2d!
let seed = 1337; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const boot = (a, b, lbl) => {
  const N = a.length, B = 14; let wEq = 0, wSr = 0;
  for (let p = 0; p < 5000; p++) {
    let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0;
    for (let k = 0; k < Math.ceil(N / B); k++) {
      const i0 = Math.floor(rnd() * N);
      for (let j = 0; j < B && k * B + j < N; j++) {
        const ra = a[(i0 + j) % N], rb = b[(i0 + j) % N];
        ea *= 1 + ra; eb *= 1 + rb; sa += ra; s2a += ra * ra; sb += rb; s2b += rb * rb;
      }
    }
    const sra = sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)), srb = sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N));
    if (ea > eb) wEq++; if (sra > srb) wSr++;
  }
  console.log(`  Bootstrap (5k, B=14d) ${lbl}: P(Eq > ref) = ${(wEq / 50).toFixed(1)}%, P(SR > ref) = ${(wSr / 50).toFixed(1)}%`);
};
console.log('\n=== PHASE 138D: `5,000`-PATH PAIRED BLOCK BOOTSTRAP ===');
boot(r8_2d.rs, r24Ref.rs, '8h tr=2d vs 24h tr=5d (7bp)');
boot(r8_2d.rs, r24_2d.rs, '8h tr=2d vs 24h tr=2d (7bp)');

// Save winning daily series for Wallet A fusion & further checks!
const r8_2d_mkr = runSim('m5_f8_50', { mode: '8h', trDays: 2, fee: 0.0003 });
const r8_2d_2x = runSim('m5_f8_50', { mode: '8h', trDays: 2, fee: 0.0014 });
const r8_2d_m10 = runSim('m5_f8_50', { mode: '8h', trDays: 2, q: 0.10, bufQ: 0.20 });
const r8_2d_m10_2x = runSim('m5_f8_50', { mode: '8h', trDays: 2, q: 0.10, bufQ: 0.20, fee: 0.0014 });
await fs.writeFile(path.join(SCRATCH, 'phase138_8h_continuous_5_5y.json'), JSON.stringify({
  ds: r8_2d.ds,
  m5_24_5: r24Ref.rs,
  m5_24_2: r24_2d.rs,
  m5_8_2: r8_2d.rs,
  m5_8_2_mkr: r8_2d_mkr.rs,
  m5_8_2_2x: r8_2d_2x.rs,
  m10_8_2: r8_2d_m10.rs,
  m10_8_2_2x: r8_2d_m10_2x.rs,
}));
