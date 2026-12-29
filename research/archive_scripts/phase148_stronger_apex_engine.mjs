/**
 * PHASE 148 — **BUILD IT STRONGER, BETTER (`686c`, `5.9Y = 2021-01 → 2026-11`, `51,840` `1h` BARS)**
 *
 * Tests 5 genuinely new, zero-bloat first-principles upgrades on top of `§85`:
 *   1. **Dual Death-Spiral Defense:** `lR7 >= -35%` (pre-entry) **+** intraday `LONG kill (-25% & f8 < -0.5%)` (day-1 post-entry)!
 *   2. **Multi-Tranche `SHORT` Partial-TP:** removes single-threshold `TP=12%` fragility!
 *      - `50% @ +8% + 50% @ +16%`
 *      - `50% @ +10% + 50% @ +18%`
 *      - `33% @ +8% + 33% @ +14% + 34% @ +22%`
 *      - `50% @ +10% + 50% @ +15%`
 *      - *(All tested on BOTH `nextOpen 7bp` ZERO wick magic AND `wick 3bp`!)*
 *   3. **`STABLES 30d` (`t-1` causal!) scaling:** `1.00×` when `>= 0`, `0.75×` or `0.65×` when `< 0`!
 *   4. **True `50/50` `M10 + M5` Ensemble & `EX-TOP-10`, `AC $100k / $1M`, `2× fee + 3% SL`, `MISS 25%`, `5k` paired bootstrap!**
 *   5. **`Wallet A(FIX40)` + `APEX` Capital-Allocation Frontier:** `buf = 0.05 / 0.10 / 0.20` × `uMax = 0.40 / 0.50 / 0.60`
 *      *(STRICT single-balance `maxExp === 1.0000×, leakD === 0`, `0% V5`, `100% UNCAPPED`!)*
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
const DAY = 86_400_000, HOUR = 3_600_000, H8 = 8 * HOUR;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function normCdf(x) { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2); const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return x >= 0 ? 1 - p : p; }
function dsr(rs, M = 3000) { const n = rs.length, mu = mean(rs), sd = std(rs); if (sd <= 0) return { sr: 0, dsr: 0 }; const srD = mu / sd, sk = mean(rs.map((r) => ((r - mu) / sd) ** 3)), ku = mean(rs.map((r) => ((r - mu) / sd) ** 4)), g = 0.5772156649; const invN = (p) => { const a = Math.sqrt(-2 * Math.log(1 - p)); return a - (2.30753 + 0.27061 * a) / (1 + 0.99229 * a + 0.04481 * a * a); }; const sr0D = (1 / Math.sqrt(n - 1)) * ((1 - g) * invN(1 - 1 / M) + g * invN(1 - 1 / (M * Math.E))); return { sr: srD * Math.sqrt(365), dsr: normCdf(((srD - sr0D) * Math.sqrt(n - 1)) / Math.sqrt(Math.max(1e-6, 1 - sk * srD + ((ku - 1) / 4) * srD * srD))) * 100 }; }
function predV2(t, s) { const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]]; let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i]; return sig(z); }
function pr(lbl, rs, ds) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, { sr, dsr: dv } = dsr(rs, 3000), wD = (Math.min(...rs) * 100).toFixed(1) + '%';
  const h1 = [], h2 = []; for (let i = 0; i < ds.length; i++) (ds[i] < '2024-01-01' ? h1 : h2).push(rs[i]);
  const sH = (arr) => { let x = 1, p = 1, d = 0; for (const r of arr) { x *= Math.max(0.01, 1 + r); p = Math.max(p, x); d = Math.max(d, (p - x) / p * 100); } return { d, sr: std(arr) > 0 ? mean(arr) / std(arr) * Math.sqrt(365) : 0 }; };
  const a1 = sH(h1), a2 = sH(h2);
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < ds.length; i++) if (ds[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(9)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(4)} DSR${dv.toFixed(0).padStart(3)}% wD:${wD.padStart(6)} | H1:${a1.sr.toFixed(2)} H2:${a2.sr.toFixed(2)} | ${yr}`);
}

// 1. Load pure mega_7y 1d + funding + STABLES + FNG
const stMap = new Map(), fngMap = new Map();
const stArr = (await readJson(path.join(CACHE, 'frontier_data/defillama_stables.json'))) || [];
for (let i = 30; i < stArr.length; i++) { const [t, v] = stArr[i], [, v30] = stArr[i - 30]; if (v30 > 0) stMap.set(new Date(t).toISOString().slice(0, 10), (v - v30) / v30); }
for (const [t, v] of (await readJson(path.join(CACHE, 'frontier_data/fng.json'))) || []) fngMap.set(new Date(t).toISOString().slice(0, 10), +v);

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

/**
 * Supports multi-tranche partial TP: e.g. `tpLadder = [[0.08, 0.5], [0.16, 0.5]]`
 * Each rung `[tpPct, frac]` closes `frac * initialW` when hit!
 */
function sim({
  q = 0.10, bufQ = 0.20, maxRv = 0.18, lR7Floor = -0.35, lKill = false,
  sSL = 0.40, coolH = 48, tpLadder = [[0.12, 1.0]],
  tpMode = 'nextOpen', fee = 0.0007, tpFee = 0.0007, slSlip = 0.0015,
  stablesScale = 1.0, // if < 1, scale gross exposure when STABLES 30d < 0 (strictly t-1 causal!)
  startEq = 10000, acCoef = 0, missFrac = 0, dropSyms = null,
} = {}) {
  const nSlots = 6, slots = Array.from({ length: nSlots }, () => []);
  const cdUntil = new Map(), dailyRet = new Map(), symPnl = new Map();
  let eq = startEq, prevDayEq = startEq;
  for (let ti = 0; ti < tTimes.length; ti++) {
    const t0 = tTimes[ti], slot = ti % nSlots;
    const prevD = new Date(t0 - DAY).toISOString().slice(0, 10);
    const stM = (stablesScale < 1 && (stMap.get(prevD) ?? 0) < 0) ? stablesScale : 1.0;

    let cand = snaps[ti].filter((x) => !dropSyms || !dropSyms.has(x.sym));
    cand.sort((a, b) => b.qv7 - a.qv7); cand = cand.slice(0, 75);
    let fSpread = 0;
    if (cand.length >= 10) {
      const zA = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
      const zf8 = zA(cand.map((x) => x.f8p1)), zf24 = zA(cand.map((x) => x.f24Roll)), zc3 = zA(cand.map((x) => x.c3)), zc14 = zA(cand.map((x) => x.c14));
      for (let i = 0; i < cand.length; i++) cand[i].sc = -(0.5 * zf8[i] + 0.5 * zf24[i] - 0.25 * zc14[i] - 0.20 * zc3[i]);
      const fv = cand.map((x) => x.f24Roll).sort((a, b) => a - b);
      fSpread = mean(fv.slice(-Math.ceil(fv.length * 0.15))) - mean(fv.slice(0, Math.ceil(fv.length * 0.15)));
    }
    const scMult = clamp(fSpread / 0.0012, 0.5, 1.0) * stM;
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
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0);
      const hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4;
      const addP = (x, side, sumW) => {
        const ky = `${side === 1 ? 'L' : 'S'}:${x.sym}`, w = scMult * (0.5 / nSlots) * (wt(x) / sumW);
        const ePx = symOhlc.get(x.sym)[hi0] || 1, pv = prevLive.get(ky), dw = Math.abs(w - (pv ? pv.w : 0));
        eq -= dw * eq * fee; if (acCoef > 0 && dw > 0) eq -= dw * eq * acCoef * x.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, x.qv7));
        const rungs = side === -1 ? tpLadder.map(([pct, fr]) => ({ tpPx: ePx * (1 - pct), w: w * fr, hit: false, pend: false })) : [];
        nxt.push({ sym: x.sym, side, w, w0: w, ePx, curPx: ePx, slPx: side === -1 && sSL > 0 ? ePx * (1 + sSL) : 0, rungs, closed: false, pendKill: false, qv7: x.qv7, rv20: x.rv20 });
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
        if (p.closed || p.w <= 1e-8) continue;
        const a = symOhlc.get(p.sym), o = a[hi], hiP = a[hi + 1], loP = a[hi + 2], cl = a[hi + 3];
        if (!(o > 0)) continue;
        const fPay = (fund1h.get(p.sym)?.get(ts) || 0) * (1 - missFrac);
        // Handle pending LONG kill-switch at bar open
        if (p.pendKill) {
          const c = p.w * p.side * ((o - p.curPx) / p.curPx) - p.w * fee - p.side * p.w * fPay;
          hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c);
          p.closed = true; p.w = 0; cdUntil.set(`L:${p.sym}`, ts + coolH * HOUR); continue;
        }
        // Handle pending nextOpen TP rungs FIRST at bar open!
        let closedNow = 0;
        if (p.side === -1 && tpMode === 'nextOpen') {
          for (const rg of p.rungs) if (!rg.hit && rg.pend) {
            const rw = Math.min(rg.w, p.w);
            const c = rw * (-1) * ((o - p.curPx) / p.curPx) - rw * tpFee + rw * fPay;
            hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c);
            p.w -= rw; rg.hit = true; closedNow += rw;
          }
          if (p.w <= 1e-8) { p.closed = true; continue; }
        }
        // Worst-case SL check BEFORE any TP rung!
        if (p.slPx > 0 && p.side === -1 && hiP >= p.slPx) {
          const ex = Math.max(p.slPx, o) * (1 + slSlip);
          const c = p.w * (-1) * ((ex - p.curPx) / p.curPx) - p.w * fee + p.w * fPay;
          hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c);
          p.closed = true; p.w = 0; cdUntil.set(`S:${p.sym}`, ts + coolH * HOUR); continue;
        }
        // Check TP rungs inside bar
        if (p.side === -1) {
          for (const rg of p.rungs) if (!rg.hit && p.w > 1e-8) {
            if (tpMode === 'wick' && loP <= rg.tpPx) {
              const rw = Math.min(rg.w, p.w);
              const c = rw * (-1) * ((rg.tpPx - p.curPx) / p.curPx) - rw * tpFee + rw * fPay;
              hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c);
              p.w -= rw; rg.hit = true;
            } else if (tpMode === 'nextOpen' && cl <= rg.tpPx) rg.pend = true;
          }
          if (p.w <= 1e-8) { p.closed = true; continue; }
        }
        // Causal LONG intraday death-spiral kill-switch (-25% from entry AND last 8h funding < -0.5%)
        if (lKill && p.side === 1 && (cl - p.ePx) / p.ePx <= -0.25 && (fund8h.get(p.sym)?.get(ts - H8) || 0) < -0.005) p.pendKill = true;
        // Mark remaining open weight to bar close
        const c = p.w * p.side * ((cl - p.curPx) / p.curPx) - p.side * p.w * fPay;
        hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.curPx = cl;
      }
      eq = Math.max(10, startEq * Math.max(0.01, 1 + hPnl));
      if (new Date(ts + HOUR).getUTCHours() === 0) { dailyRet.set(dk, (eq - prevDayEq) / prevDayEq); prevDayEq = eq; }
    }
  }
  const ds = [...dailyRet.keys()].sort(), rs = ds.map((d) => dailyRet.get(d));
  return { rs, ds, symPnl };
}

console.log('=== PHASE 148A: DUAL DEATH-SPIRAL + PARTIAL-TP LADDER + `STABLES 30d` (`M10 rv18 nextOpen 7bp`!) ===');
const ref = sim({ lKill: false, lR7Floor: -0.35 });
const rBoth = sim({ lKill: true, lR7Floor: -0.35 });
pr('REF M10 rv18 lR7-35 TP12 (N7)', ref.rs, ref.ds);
pr('DUAL: lR7-35 + LONG-KILL (N7)', rBoth.rs, ref.ds);
pr('DUAL + TP 50@8% / 50@16% (N7)', sim({ lKill: true, tpLadder: [[0.08, 0.5], [0.16, 0.5]] }).rs, ref.ds);
pr('DUAL + TP 50@10% / 50@18% (N7)', sim({ lKill: true, tpLadder: [[0.10, 0.5], [0.18, 0.5]] }).rs, ref.ds);
pr('DUAL + TP 50@10% / 50@15% (N7)', sim({ lKill: true, tpLadder: [[0.10, 0.5], [0.15, 0.5]] }).rs, ref.ds);
pr('DUAL + TP 33/33/34 @ 8/14/22 (N7)', sim({ lKill: true, tpLadder: [[0.08, 0.33], [0.14, 0.33], [0.22, 0.34]] }).rs, ref.ds);
pr('DUAL + TP12 + STABLES<0=0.75x (N7)', sim({ lKill: true, stablesScale: 0.75 }).rs, ref.ds);
pr('DUAL + TP12 + STABLES<0=0.65x (N7)', sim({ lKill: true, stablesScale: 0.65 }).rs, ref.ds);
pr('DUAL + TP 50@8/16 + STBL 0.75x (N7)', sim({ lKill: true, tpLadder: [[0.08, 0.5], [0.16, 0.5]], stablesScale: 0.75 }).rs, ref.ds);
pr('DUAL + TP 50@8/16 (W3)', sim({ lKill: true, tpLadder: [[0.08, 0.5], [0.16, 0.5]], tpMode: 'wick', tpFee: 0.0003 }).rs, ref.ds);
pr('DUAL + TP12 (W3)', sim({ lKill: true, tpMode: 'wick', tpFee: 0.0003 }).rs, ref.ds);
pr('DUAL + TP12 + STBL 0.75x (W3)', sim({ lKill: true, stablesScale: 0.75, tpMode: 'wick', tpFee: 0.0003 }).rs, ref.ds);

console.log('\n=== PHASE 148B: `DUAL` `M10` / `M5` / `50-50 ENSEMBLE` DESTROYER (`EX-TOP-10`, `AC $1M`, `2× FEE+3% SL`, `5k BOOT`) ===');
const m10D_n7 = sim({ lKill: true });
const m10D_w3 = sim({ lKill: true, tpMode: 'wick', tpFee: 0.0003 });
const m10D_q = sim({ lKill: true, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 });
const m5D_n7 = sim({ q: 0.15, bufQ: 0.25, lKill: true });
const m5D_w3 = sim({ q: 0.15, bufQ: 0.25, lKill: true, tpMode: 'wick', tpFee: 0.0003 });
const m5D_q = sim({ q: 0.15, bufQ: 0.25, lKill: true, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 });
const ens_n7 = m10D_n7.rs.map((r, i) => 0.5 * r + 0.5 * m5D_n7.rs[i]);
const ens_w3 = m10D_w3.rs.map((r, i) => 0.5 * r + 0.5 * m5D_w3.rs[i]);
const t10D = new Set([...m10D_n7.symPnl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]));
pr('M10 DUAL TP12 (N7)', m10D_n7.rs, ref.ds);
pr('M10 DUAL TP12 (W3)', m10D_w3.rs, ref.ds);
pr('M10 DUAL 2xFEE+3%SL', m10D_q.rs, ref.ds);
pr('M10 DUAL AC $100k', sim({ lKill: true, startEq: 100000, acCoef: 0.7 }).rs, ref.ds);
pr('M10 DUAL AC $1M', sim({ lKill: true, startEq: 1000000, acCoef: 0.7 }).rs, ref.ds);
pr('M10 DUAL MISS 25% FD', sim({ lKill: true, missFrac: 0.25 }).rs, ref.ds);
pr('M10 DUAL EX-TOP-10 (N7)', sim({ lKill: true, dropSyms: t10D }).rs, ref.ds);
pr('M10 DUAL EX-TOP-10 (W3)', sim({ lKill: true, tpMode: 'wick', tpFee: 0.0003, dropSyms: t10D }).rs, ref.ds);
pr('M5  DUAL TP12 (N7)', m5D_n7.rs, ref.ds);
pr('M5  DUAL TP12 (W3)', m5D_w3.rs, ref.ds);
pr('M5  DUAL AC $1M', sim({ q: 0.15, bufQ: 0.25, lKill: true, startEq: 1000000, acCoef: 0.7 }).rs, ref.ds);
pr('50/50 ENS (M10+M5 DUAL N7)', ens_n7, ref.ds);
pr('50/50 ENS (M10+M5 DUAL W3)', ens_w3, ref.ds);
let seed = 2026; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
let wEq = 0, wSr = 0; const N = ref.rs.length, B = 14;
for (let p = 0; p < 5000; p++) { let ea = 1, eb = 1, sa = 0, s2a = 0, sb = 0, s2b = 0; for (let kk = 0; kk < Math.ceil(N / B); kk++) { const i0 = Math.floor(rnd() * N); for (let j = 0; j < B && kk * B + j < N; j++) { const ra = m10D_n7.rs[(i0 + j) % N], rb = ref.rs[(i0 + j) % N]; ea *= 1 + ra; eb *= 1 + rb; sa += ra; s2a += ra * ra; sb += rb; s2b += rb * rb; } } if (ea > eb) wEq++; if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wSr++; }
console.log(`  Bootstrap (5k, B=14d) DUAL vs lR7-35 only: P(Eq > ref) = ${(wEq / 50).toFixed(1)}%, P(SR > ref) = ${(wSr / 50).toFixed(1)}%`);

// Free 1h TypedArrays before Wallet A load
symOhlc.clear(); snaps.length = 0;

// === PHASE 148C: `WALLET A(FIX40)` + `APEX DUAL` `buf × uMax` ALLOCATION FRONTIER (`maxExp === 1.0000×, leakD === 0`!) ===
async function extractFromLd(ld, btcM, era) {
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
      trs.push({ era, sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs;
}
async function load21() { const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json'))); const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const ld = []; for (let i = 0; i < syms.length; i += 25) { const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 180 && Array.isArray(fl) ? { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]])), '21-24'); }
async function loadH1() { const sm = new Map(); for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } } const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort(); const agg1h = (csv) => { const mp = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }; const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; }; const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1h(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]); const ld = []; for (let i = 0; i < syms.length; i += 12) { const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1h(kc)) bm.set(r[0], r); fl.push(...parseF(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 180 ? { sym, kl, fl } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, btcM, 'H1_25'); }
const [t21, tH1] = await Promise.all([load21(), loadH1()]);
const t18 = raw18.map((t) => ({ era: '18M_1m', sym: t.sym, ts: t.ts, code: t.code, e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) }, ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] }, ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] }, snaps: t.snaps }));
const allWa = [...t21, ...tH1, ...t18].sort((a, b) => a.ts - b.ts);
function simWA(coreRs, { maxOpen = 20, pctEq = 0.05, buf = 0.20, uMax = 0.40, hardGap = 0, softSlip = 0, entrySlipBps = 0 } = {}) {
  const res = allWa.map((t) => {
    const slDist = Math.max(2, t.e.slDistPct), fee = 0.12 + entrySlipBps / 100;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 + entrySlipBps / 100 : fee) - (re === 'S' ? hardGap : 0), hit = false, mfe = 0; const unr = new Map();
    for (const sn of t.snaps) {
      if (sn[17] >= t.ex48.bts) break; unr.set(new Date(sn[17]).toISOString().slice(0, 10), Math.max(-100, sn[1] + sn[14] - fee * 0.5));
      if (sn[0] < 60 || sn[0] % 60 !== 0) continue; if (sn[2] > mfe) mfe = sn[2];
      if ((t.code === 'CAPITULATION_FLIP' || t.code === 'STRONG_SHORT') && sn[1] >= 40) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
      if (mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
      if (t.code === 'FLIP_SHORT' && sn[13] / slDist < 0.35) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; }
      if (t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; }
    }
    if (!hit && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') { netR = t.ex72.pxR + t.ex72.fAcc - fee - (t.ex72.re === 'S' ? hardGap : 0); exTs = t.ex72.bts; }
    return { ...t, exTs, netR: Math.max(-100, netR), slDist, unr };
  });
  let eq = 10000, prevWc = 1 - buf, prevEq = 10000, ti = 0, leakD = 0, maxExp = 0; const open = [], act = new Set(), cd = new Map(), ch = [], drs = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { eq += open[i].m * open[i].netR / 100; cd.set(open[i].sym, open[i].exTs + 24 * HOUR); act.delete(open[i].sym); open.splice(i, 1); } };
  for (let di = 0; di < ref.ds.length; di++) {
    const dk = ref.ds[di], t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1; fl(t00);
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

console.log('\n=== PHASE 148C: `APEX` `WALLET A(FIX40)` × `buf × uMax` (`686c`, `5.9Y`, `0% V5`, `maxExp === 1.0000×, leakD === 0`!) ===');
for (const [b, u] of [[0.20, 0.40], [0.10, 0.40], [0.05, 0.40], [0.10, 0.50], [0.05, 0.60], [0.00, 0.50]]) {
  const r = simWA(m10D_n7.rs, { buf: b, uMax: u });
  pr(`A20+M10_DUAL(N7) buf=${(b * 100).toFixed(0)}/u=${(u * 100).toFixed(0)}`, r.drs, ref.ds);
  if (r.leakD > 0) console.log(`    LEAK ALERT: maxExp=${r.maxExp.toFixed(4)}x, leakD=${r.leakD}`);
}
console.log('  ------------------------------------');
pr('A20+M10_DUAL(W3) buf=5/u=50', simWA(m10D_w3.rs, { buf: 0.05, uMax: 0.50 }).drs, ref.ds);
pr('A20+M10_DUAL(QUAD) buf=5/u=50', simWA(m10D_q.rs, { buf: 0.05, uMax: 0.50, hardGap: 20, softSlip: 5, entrySlipBps: 50 }).drs, ref.ds);
pr('A20+ENS_DUAL(N7) buf=5/u=50', simWA(ens_n7, { buf: 0.05, uMax: 0.50 }).drs, ref.ds);
pr('A20+ENS_DUAL(W3) buf=5/u=50', simWA(ens_w3, { buf: 0.05, uMax: 0.50 }).drs, ref.ds);
pr('A20+M5_DUAL(N7)  buf=5/u=50', simWA(m5D_n7.rs, { buf: 0.05, uMax: 0.50 }).drs, ref.ds);
pr('A20+M5_DUAL(W3)  buf=5/u=50', simWA(m5D_w3.rs, { buf: 0.05, uMax: 0.50 }).drs, ref.ds);
pr('A20+M5_DUAL(QUAD) buf=5/u=50', simWA(m5D_q.rs, { buf: 0.05, uMax: 0.50, hardGap: 20, softSlip: 5, entrySlipBps: 50 }).drs, ref.ds);
const a10Best = simWA(m10D_n7.rs, { maxOpen: 10, pctEq: 0.10, buf: 0.05, uMax: 0.50 });
pr('A10+M10_DUAL(N7) buf=5/u=50', a10Best.drs, ref.ds);
pr('A10+M10_DUAL(W3) buf=5/u=50', simWA(m10D_w3.rs, { maxOpen: 10, pctEq: 0.10, buf: 0.05, uMax: 0.50 }).drs, ref.ds);
const applyFng = (rs, L) => rs.map((r, i) => { const v = fngMap.get(ref.ds[i - 1] || ref.ds[i]); return (v !== undefined && v > 75) ? L * r - (L - 1) * (0.06 / 365) : r; });
const apexW3 = simWA(m10D_w3.rs, { buf: 0.05, uMax: 0.50 }).drs;
const apexN7 = simWA(m10D_n7.rs, { buf: 0.05, uMax: 0.50 }).drs;
pr('A20+M10_DUAL(N7) b5/u50+FNG>75=1.5x', applyFng(apexN7, 1.5), ref.ds);
pr('A20+M10_DUAL(W3) b5/u50+FNG>75=1.5x', applyFng(apexW3, 1.5), ref.ds);
pr('A20+M10_DUAL(W3) b5/u50 1.50x', apexW3.map((r) => Math.max(-0.99, 1.5 * r - 0.5 * (0.06 / 365))), ref.ds);
console.log(`  FINAL LEAK AUDIT: maxExp=${a10Best.maxExp.toFixed(4)}x, leakD=${a10Best.leakD}`);
