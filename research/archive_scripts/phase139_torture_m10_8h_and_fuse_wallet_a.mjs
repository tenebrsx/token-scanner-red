/**
 * PHASE 139 — TORTURE-TEST `M10 8H TR=2D + spreadScale<=1x` (`$502k, 104%, DD 23.3%, SR 2.48`)
 *             + `2020` BLIND `tr=2d/3d` CHECK (`mega_7y`)
 *             + `100% STANDALONE WALLET A` (`0% V5`, `<= 1.0000×`, `leakD === 0`, true daily MTM, `QUAD`!)
 *             + `5,000`-PATH PAIRED BOOTSTRAP (`M10 8h tr=2d` vs `M5 24h tr=5d`!)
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
const MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const { trades: raw18 } = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase97_1m_monitor_data.json'), 'utf8'));
const saved = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase138_8h_continuous_5_5y.json'), 'utf8'));
const DAY = 86_400_000, HOUR = 3_600_000, H8 = 8 * HOUR;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(rs, M = 1200) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }
function predV2(t, s) { const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]]; let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i]; return sig(z); }
function pr(lbl, rs, ds) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 1200), wD = (Math.min(...rs) * 100).toFixed(1) + '%';
  const yr = [2020, 2021, 2022, 2023, 2024, 2025, 2026].filter((y) => ds.some((d) => d.startsWith(String(y)))).map((y) => { let x = 1; for (let i = 0; i < ds.length; i++) if (ds[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(8)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(5)} | DSR${dv.toFixed(0).padStart(3)}% wD:${wD.padStart(6)} | ${yr}`);
}

// === PART A: BLIND `2020` + `7.0Y` `tr=2d/3d/5d` CHECK ON PURE `mega_7y` (ZERO `2020` TUNING!) ===
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayMap = new Map(), fund8h = new Map(), fundDay = new Map();
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  const dm = new Map(); for (const r of arr) dm.set(+r[0], { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 });
  dayMap.set(sym, dm);
  const rf = await readJson(path.join(FUND, f)); const f8 = new Map(), fd = new Map(), seen = new Set();
  if (Array.isArray(rf)) for (const e of rf) { const ts = +e[0], r = +e[1]; if (!(ts > 0) || !Number.isFinite(r) || seen.has(ts)) continue; seen.add(ts); f8.set(Math.floor(ts / H8) * H8, (f8.get(Math.floor(ts / H8) * H8) || 0) + r); fd.set(Math.floor(ts / DAY) * DAY, (fd.get(Math.floor(ts / DAY) * DAY) || 0) + r); }
  fund8h.set(sym, f8); fundDay.set(sym, fd);
}
const symsM = [...dayMap.keys()];
const d7 = []; for (let d = Date.UTC(2020, 1, 1); d <= Date.UTC(2026, 11, 24); d += DAY) d7.push(d);
const d7S = d7.map((d) => new Date(d).toISOString().slice(0, 10));
const pools7 = d7.map((d) => {
  const pool = [];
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
  return top;
});
function run7(q, bufQ, tr, fee = 0.0007) {
  const slots = Array.from({ length: tr }, () => new Map()), rs = [];
  for (let di = 0; di < d7.length; di++) {
    const d = d7[di], univ = pools7[di], slot = di % tr, prev = slots[slot], nxt = new Map();
    if (univ.length >= 10) {
      const ranked = [...univ].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym)), longs = [], shorts = [];
      for (const p of prev.values()) { const o = univ.find((x) => x.sym === p.sym); if (!o) continue; if (p.side === 1 && kL.has(p.sym)) longs.push(o); if (p.side === -1 && kS.has(p.sym)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym)) shorts.push(x); }
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (0.5 / tr) * (wt(x) / lS) });
      for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (0.5 / tr) * (wt(x) / sS) });
    }
    let to = 0; for (const [k2, v] of nxt) to += Math.abs(v.w - (prev.get(k2)?.w || 0)); for (const [k2, v] of prev) if (!nxt.has(k2)) to += v.w;
    slots[slot] = nxt; let dr = -to * fee;
    for (let s = 0; s < tr; s++) for (const p of slots[s].values()) { const b = dayMap.get(p.sym)?.get(d); if (!b || !(b.o > 0) || !(b.c > 0)) continue; dr += p.w * (p.side * ((b.c - b.o) / b.o) - p.side * (fundDay.get(p.sym)?.get(d) || 0)); }
    rs.push(dr);
  }
  return rs;
}
console.log('=== PHASE 139A: `BLIND 2020` + `7.0Y` PURE `mega_7y` (`tr=2d/3d/5d` CHECK, `7bp` taker, **100% UNCAPPED**) ===');
pr('M5  24h tr=5d (7.0Y)', run7(0.15, 0.25, 5), d7S);
pr('M5  24h tr=3d (7.0Y)', run7(0.15, 0.25, 3), d7S);
pr('M5  24h tr=2d (7.0Y)', run7(0.15, 0.25, 2), d7S);
pr('M10 24h tr=5d (7.0Y)', run7(0.10, 0.20, 5), d7S);
pr('M10 24h tr=3d (7.0Y)', run7(0.10, 0.20, 3), d7S);
pr('M10 24h tr=2d (7.0Y)', run7(0.10, 0.20, 2), d7S);

// === PART B: TORTURE-TEST `M10 8h tr=2d + spreadScale<=1x` ON CONTINUOUS `5.5Y` ===
const b8BySym = new Map();
function addBar(mp, ts, o, c) { if (!(ts > 0 && o > 0 && c > 0)) return; const bk = Math.floor(ts / H8) * H8; const ex = mp.get(bk); if (!ex) mp.set(bk, { o, c, t0: ts, t1: ts }); else { if (ts < ex.t0) { ex.t0 = ts; ex.o = o; } if (ts >= ex.t1) { ex.t1 = ts; ex.c = c; } } }
const d21 = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
for (const f of (await fs.readdir(d21)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) { const sym = f.replace('.json', ''), kl = await readJson(path.join(d21, f)); if (!Array.isArray(kl)) continue; if (!b8BySym.has(sym)) b8BySym.set(sym, new Map()); const mp = b8BySym.get(sym); for (const r of kl) addBar(mp, +r[0], +r[1], +r[4]); }
const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
const zList = []; for (const { dir, months } of ZIPS) for (const f of await fs.readdir(dir)) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (m && months.includes(m[2]) && dayMap.has(m[1])) zList.push({ sym: m[1], fp: path.join(dir, f) }); }
for (let i = 0; i < zList.length; i += 24) await Promise.all(zList.slice(i, i + 24).map(async ({ sym, fp }) => { const csv = await unzipCsv(fp); if (!csv) return; if (!b8BySym.has(sym)) b8BySym.set(sym, new Map()); const mp = b8BySym.get(sym); for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','); addBar(mp, +p[0], +p[1], +p[4]); } }));
for (const sub of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m']) { const dr = path.join(CACHE, sub); for (const f of (await fs.readdir(dr)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) { const sym = f.replace('.json', ''), kl = await readJson(path.join(dr, f)); if (!Array.isArray(kl)) continue; if (!b8BySym.has(sym)) b8BySym.set(sym, new Map()); const mp = b8BySym.get(sym); for (const r of kl) addBar(mp, +r[0], +r[1], +r[4]); } }
const tStart = Date.UTC(2021, 0, 1), tEnd = Date.UTC(2026, 5, 29, 8), times = []; for (let t = tStart; t <= tEnd; t += H8) times.push(t);
const syms8 = [...b8BySym.keys()], dfCache = new Map();
function getDF(sym, dm0) {
  const k = `${sym}|${dm0}`; if (dfCache.has(k)) return dfCache.get(k);
  const dm = dayMap.get(sym), fd = fundDay.get(sym), yb = dm?.get(dm0 - DAY); if (!yb || yb.qv < 3e6) { dfCache.set(k, null); return null; }
  let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = [];
  for (let i = 22; i >= 1; i--) { const hd = dm0 - i * DAY, b = dm.get(hd); if (!b) continue; cs.push(b.c); const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0; if (i <= 3) { c3 += cv; n3++; } if (i <= 7) { qv7 += b.qv; qn++; } if (i <= 14) { c14 += cv; n14++; } }
  const f1d = fd?.get(dm0 - DAY); if (cs.length < 15 || f1d === undefined) { dfCache.set(k, null); return null; }
  const qAvg = qv7 / Math.max(1, qn); if (qAvg < 25e6) { dfCache.set(k, null); return null; }
  const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1]));
  const o = { qv7: qAvg, rv20: Math.max(0.03, std(rets)), f1d, c3: c3 / Math.max(1, n3), c14: c14 / Math.max(1, n14) }; dfCache.set(k, o); return o;
}
const univs = times.map((t0) => {
  const dm0 = Math.floor(t0 / DAY) * DAY, pool = [];
  for (const sym of syms8) {
    const df = getDF(sym, dm0); if (!df) continue;
    const mp = b8BySym.get(sym), curB = mp.get(t0), nxtB = mp.get(t0 + H8); if (!curB || !(curB.o > 0)) continue;
    const exPx = nxtB && nxtB.o > 0 ? nxtB.o : curB.c;
    const fNow = fund8h.get(sym)?.get(t0) || 0, f8p1 = fund8h.get(sym)?.get(t0 - H8) ?? df.f1d / 3;
    const f24Roll = f8p1 + (fund8h.get(sym)?.get(t0 - 2 * H8) ?? df.f1d / 3) + (fund8h.get(sym)?.get(t0 - 3 * H8) ?? df.f1d / 3);
    pool.push({ sym, ...df, ret8: clamp((exPx - curB.o) / curB.o, -0.35, 0.60), fNow, f8p1, f24Roll });
  }
  pool.sort((a, b) => b.qv7 - a.qv7); const top = pool.slice(0, 75);
  const zA = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
  const zf8 = zA(top.map((x) => x.f8p1)), zf24 = zA(top.map((x) => x.f24Roll)), zc3 = zA(top.map((x) => x.c3)), zc14 = zA(top.map((x) => x.c14));
  for (let i = 0; i < top.length; i++) top[i].sc = -(0.5 * zf8[i] + 0.5 * zf24[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
  const fVals = top.map((x) => x.f24Roll).sort((a, b) => a - b);
  const fSpread = fVals.length >= 10 ? mean(fVals.slice(-Math.ceil(fVals.length * 0.15))) - mean(fVals.slice(0, Math.ceil(fVals.length * 0.15))) : 0;
  return { fSpread, top, map: new Map(top.map((x) => [x.sym, x])) };
});
function runM10({ trDays = 2, q = 0.10, bufQ = 0.20, fee = 0.0007, startEq = 10000, acCoef = 0, missFrac = 0, dropSyms = null, spreadScale = true } = {}) {
  const nSlots = trDays * 3, slots = Array.from({ length: nSlots }, () => new Map()), rs8 = [], symPnl = new Map(); let eq = startEq;
  for (let ti = 0; ti < univs.length; ti++) {
    const { fSpread, top, map } = univs[ti], sc = spreadScale ? clamp(fSpread / 0.0012, 0.5, 1.0) : 1.0;
    const cand = dropSyms ? top.filter((x) => !dropSyms.has(x.sym)) : top, slot = ti % nSlots, prev = slots[slot], nxt = new Map();
    let to = 0, imp = 0;
    if (cand.length >= 10) {
      const ranked = [...cand].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym)), longs = [], shorts = [];
      for (const p of prev.values()) { const o = cand.find((x) => x.sym === p.sym); if (!o) continue; if (p.side === 1 && kL.has(p.sym)) longs.push(o); if (p.side === -1 && kS.has(p.sym)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym)) shorts.push(x); }
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      for (const x of longs) nxt.set(`L:${x.sym}`, { sym: x.sym, side: 1, w: (0.5 / nSlots) * (wt(x) / lS), qv7: x.qv7, rv20: x.rv20 });
      for (const x of shorts) nxt.set(`S:${x.sym}`, { sym: x.sym, side: -1, w: (0.5 / nSlots) * (wt(x) / sS), qv7: x.qv7, rv20: x.rv20 });
      for (const [k2, v] of nxt) { const dw = Math.abs(v.w - (prev.get(k2)?.w || 0)); to += dw; if (acCoef > 0 && dw > 0) imp += dw * acCoef * v.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, v.qv7)); }
      for (const [k2, v] of prev) if (!nxt.has(k2)) { to += v.w; if (acCoef > 0) imp += v.w * acCoef * v.rv20 * Math.sqrt((v.w * eq) / Math.max(1e6, v.qv7)); }
      slots[slot] = nxt;
    }
    let r8 = -to * fee * sc - imp * sc;
    for (let s = 0; s < nSlots; s++) for (const p of slots[s].values()) { const x = map.get(p.sym); if (!x) continue; const c = sc * p.w * (p.side * x.ret8 - p.side * x.fNow * (1 - missFrac)); r8 += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); }
    eq *= Math.max(0.01, 1 + r8); rs8.push(r8);
  }
  const mp = new Map(); for (let i = 0; i < rs8.length; i++) { const d = new Date(times[i]).toISOString().slice(0, 10); mp.set(d, (1 + (mp.get(d) || 0)) * (1 + rs8[i]) - 1); }
  const ds = [...mp.keys()].sort(); return { ds, rs: ds.map((d) => mp.get(d)), symPnl };
}

console.log('\n=== PHASE 139B: RUTHLESS DESTROYER TORTURE OF `M10 8h tr=2d + spreadScale<=1x` (`5.5Y`, **100% UNCAPPED**) ===');
const m10Base = runM10({ fee: 0.0007 });
const m10Mak = runM10({ fee: 0.0003 });
const m10_2x = runM10({ fee: 0.0014 });
const m10_3x = runM10({ fee: 0.0021 });
const m10Ac100 = runM10({ startEq: 100000, acCoef: 0.7 });
const m10Ac1M = runM10({ startEq: 1000000, acCoef: 0.7 });
const m10Ms25 = runM10({ missFrac: 0.25 });
const top10M = [...m10Base.symPnl.entries()].sort((a, b) => b[1] - a[1]);
const m10ExBnb = runM10({ dropSyms: new Set(['ALPACAUSDT', 'BNBUSDT']) });
const m10Ex5 = runM10({ dropSyms: new Set(top10M.slice(0, 5).map((x) => x[0])) });
const m10Ex10 = runM10({ dropSyms: new Set(top10M.slice(0, 10).map((x) => x[0])) });
pr('M10 8h tr=2d spS  3bp MAKER', m10Mak.rs, m10Mak.ds);
pr('M10 8h tr=2d spS  7bp TAKER', m10Base.rs, m10Base.ds);
pr('M10 8h tr=2d spS 14bp (2x FEE!)', m10_2x.rs, m10_2x.ds);
pr('M10 8h tr=2d spS 21bp (3x FEE!)', m10_3x.rs, m10_3x.ds);
pr('M10 8h tr=2d spS AC $100k start!', m10Ac100.rs, m10Ac100.ds);
pr('M10 8h tr=2d spS AC $1M start!', m10Ac1M.rs, m10Ac1M.ds);
pr('M10 8h tr=2d spS MISS 25% FUND!', m10Ms25.rs, m10Ms25.ds);
console.log('  M10 Top-10:', top10M.slice(0, 10).map(([s, v]) => `${s}(+${(v * 100).toFixed(0)}%)`).join(', '));
pr('M10 8h tr=2d spS EX-ALPACA & BNB', m10ExBnb.rs, m10ExBnb.ds);
pr('M10 8h tr=2d spS EX-TOP-5 COINS', m10Ex5.rs, m10Ex5.ds);
pr('M10 8h tr=2d spS EX-TOP-10 COINS!!', m10Ex10.rs, m10Ex10.ds);
let seed = 42; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
let wEq = 0, wSr = 0; const N = m10Base.rs.length, B = 14;
for (let p = 0; p < 5000; p++) { let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0; for (let k = 0; k < Math.ceil(N / B); k++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && k * B + j < N; j++) { const ra = m10Base.rs[(i0 + j) % N], rb = saved.m5_24_5[(i0 + j) % N]; ea *= 1 + ra; eb *= 1 + rb; sa += ra; s2a += ra * ra; sb += rb; s2b += rb * rb; } } if (ea > eb) wEq++; if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wSr++; }
console.log(`  Bootstrap (5k, B=14d) M10 8h tr=2d spS vs M5 24h tr=5d: P(Eq > ref) = ${(wEq / 50).toFixed(1)}%, P(SR > ref) = ${(wSr / 50).toFixed(1)}%`);

// === PART C: FUSE INTO `100% STANDALONE WALLET A` (`0% V5`, `<= 1.0000×`, `leakD === 0`, TRUE DAILY MTM!) ===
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
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex72 = null; const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav; const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) : Math.min(sl, o), pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100; if (!ex48) ex48 = { pxR, fAcc, bts, re: 'S' }; ex72 = { pxR, fAcc, bts, re: 'S' }; break; }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T' }; ex72 = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100;
        snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]);
        if (f === 48) ex48 = { pxR: curR, fAcc, bts, re: 'E' }; if (f === 72) ex72 = { pxR: curR, fAcc, bts, re: 'E' };
      }
      if (!ex48) continue;
      trs.push({ sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}
async function load1h21() { const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json'))); const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const ld = []; for (let i = 0; i < syms.length; i += 25) { const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 180 && Array.isArray(fl) ? { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]))); }
async function loadH1_25() { const sm = new Map(); for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } } const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort(); const agg1h = (csv) => { const mp = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }; const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; }; const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1h(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]); const ld = []; for (let i = 0; i < syms.length; i += 12) { const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1h(kc)) bm.set(r[0], r); fl.push(...parseF(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 180 ? { sym, kl, fl } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, btcM); }
const [t21, tH1] = await Promise.all([load1h21(), loadH1_25()]);
const t18 = raw18.map((t) => ({ sym: t.sym, ts: t.ts, code: t.code, e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) }, ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] }, ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] }, snaps: t.snaps }));
const ds5 = m10Base.ds;
const t5Y = [...t21, ...tH1, ...t18].filter((t) => t.ts >= Date.UTC(2021, 0, 1) && t.ts <= Date.UTC(2026, 5, 29, 23, 59)).sort((a, b) => a.ts - b.ts);
function simWA(coreRs, { maxOpen = 20, pctEq = 0.05, buf = 0.20, uMax = 0.40, hardGap = 0, softSlip = 0, entrySlipBps = 0 } = {}) {
  const res = t5Y.map((t) => {
    const slDist = Math.max(2, t.e.slDistPct), fee = 0.12 + entrySlipBps / 100;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 + entrySlipBps / 100 : fee) - (re === 'S' ? hardGap : 0), hit = false, mfe = 0; const unr = new Map();
    for (const sn of t.snaps) { if (sn[17] >= t.ex48.bts) break; unr.set(new Date(sn[17]).toISOString().slice(0, 10), Math.max(-100, sn[1] + sn[14] - fee * 0.5)); if (sn[0] < 60 || sn[0] % 60 !== 0) continue; if (sn[2] > mfe) mfe = sn[2]; if (mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; } if ((t.code !== 'STRONG_SHORT' && sn[13] / slDist < 0.35) || (t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55)) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; } }
    if (!hit && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') { netR = t.ex72.pxR + t.ex72.fAcc - fee - (t.ex72.re === 'S' ? hardGap : 0); exTs = t.ex72.bts; }
    return { ...t, exTs, netR: Math.max(-100, netR), slDist, unr };
  });
  let eq = 10000, prevWc = 1 - buf, prevEq = 10000, ti = 0, leakD = 0, maxExp = 0; const open = [], act = new Set(), cd = new Map(), ch = [], drs = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { eq += open[i].m * open[i].netR / 100; cd.set(open[i].sym, open[i].exTs + 24 * HOUR); act.delete(open[i].sym); open.splice(i, 1); } };
  for (let di = 0; di < ds5.length; di++) {
    const dk = ds5[di], t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1; fl(t00);
    const nav00 = Math.max(10, eq + open.reduce((s, o) => s + o.lu, 0)), u00 = Math.min(1, open.reduce((s, o) => s + o.m, 0) / nav00);
    const wC = 1 - Math.max(buf, Math.min(uMax, u00)), cN = nav00 * wC; eq -= Math.abs(wC - prevWc) * nav00 * 0.0014; prevWc = wC;
    while (ti < res.length && res[ti].ts <= t24) {
      const t = res[ti++]; if (t.ts < t00) continue; fl(t.ts);
      if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
      if (t.code === 'CAPITULATION_FLIP' && ch.filter((x) => t.ts - x <= DAY).length >= 2) continue;
      let mult = t.slDist < 15 ? 0.35 : (t.slDist >= 25 ? 1.45 : 1);
      if (t.code === 'CAPITULATION_FLIP') { if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40; const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR).length; mult *= rc <= 1 ? 1 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35)); }
      const rawM = nav00 * pctEq * clamp(mult, 0.25, 1.80), avail = Math.max(0, Math.min(nav00 * uMax, nav00 - cN) - open.reduce((s, o) => s + o.m, 0));
      const m = Math.min(rawM, avail); if (m < Math.max(8, rawM * 0.5)) continue;
      act.add(t.sym); open.push({ ...t, m, lu: 0 }); if (t.code === 'CAPITULATION_FLIP') ch.push(t.ts);
    }
    const exp = (cN + open.reduce((s, o) => s + o.m, 0)) / nav00; if (exp > maxExp) maxExp = exp; if (exp > 1.0001) leakD++;
    fl(t24); eq += cN * (coreRs[di] || 0);
    let unr = 0; for (const o of open) { const u = o.unr.get(dk); if (u !== undefined) o.lu = o.m * u / 100; unr += o.lu; }
    const ne = Math.max(10, eq + unr); drs.push((ne - prevEq) / prevEq); prevEq = ne;
  }
  return { drs, maxExp, leakD };
}

console.log('\n=== PHASE 139C: STANDALONE `WALLET A` (`5.5Y` CONTINUOUS, `0% V5`, `<= 1.0000×`, `UNCAPPED`, `$25M` FLOOR!) ===');
const aRef = simWA(saved.m5_24_5, { maxOpen: 20, pctEq: 0.05 });
const aM5_8 = simWA(saved.m5_8_2, { maxOpen: 20, pctEq: 0.05 });
const aM5_8m = simWA(saved.m5_8_2_mkr, { maxOpen: 20, pctEq: 0.05 });
const aM10_8 = simWA(m10Base.rs, { maxOpen: 20, pctEq: 0.05 });
const aM10_8m = simWA(m10Mak.rs, { maxOpen: 20, pctEq: 0.05 });
const aM10_8q = simWA(m10_2x.rs, { maxOpen: 20, pctEq: 0.05, hardGap: 20, softSlip: 5, entrySlipBps: 50 });
const a10_M10_8 = simWA(m10Base.rs, { maxOpen: 10, pctEq: 0.10 });
const a10_M10_8m = simWA(m10Mak.rs, { maxOpen: 10, pctEq: 0.10 });
const a10_M10_8q = simWA(m10_2x.rs, { maxOpen: 10, pctEq: 0.10, hardGap: 20, softSlip: 5, entrySlipBps: 50 });
console.log(`  AUDIT: maxExp=${aM10_8.maxExp.toFixed(4)}x, leakD=${aM10_8.leakD}`);
pr('REF A_20S + M5 24h tr=5d (7bp)', aRef.drs, ds5);
pr('A_20S + M5  8h tr=2d (7bp)', aM5_8.drs, ds5);
pr('A_20S + M5  8h tr=2d (3bp MKR!)', aM5_8m.drs, ds5);
pr('A_20S + M10 8h tr=2d spS (7bp!)', aM10_8.drs, ds5);
pr('A_20S + M10 8h tr=2d spS (3bp MKR!)', aM10_8m.drs, ds5);
pr('A_20S + M10 8h tr=2d spS QUAD!!', aM10_8q.drs, ds5);
pr('A_10S + M10 8h tr=2d spS (7bp!)', a10_M10_8.drs, ds5);
pr('A_10S + M10 8h tr=2d spS (3bp MKR!)', a10_M10_8m.drs, ds5);
pr('A_10S + M10 8h tr=2d spS QUAD!!', a10_M10_8q.drs, ds5);
