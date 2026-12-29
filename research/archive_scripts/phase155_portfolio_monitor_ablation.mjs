/**
 * PHASE 155 — PORTFOLIO-LEVEL MONITOR ABLATION (`20`-SLOT CONTENTION + FUSION `#27/#28/#29`)
 *
 * Strictly zero-bias follow-up to phase154 (§89):
 *   PART A — Carry LONG_KILL (-25% & f8 < -0.5%) ON vs OFF across #27 (q=.10) & #29 (q=.08):
 *     N7, W3, AC $1M, MISS 25%, FULL QUAD (2x fee + 3% SL slip), EX-T10, EX-T15,
 *     tail days, and 5,000-path paired block bootstrap (B=14d).
 *
 *   PART B — Wallet A 20-slot portfolio ablation (with slot contention, cooldowns,
 *     CAP daily cap, ATR sizing, and FULL 0..exTs MTM drawdown — NO hidden 48-72h DD!):
 *     Standalone 20-slot (100% nav), 10-slot sanity, sub-era stats (21-24 / H1_25 / 18M_1m),
 *     plus exact single-balance HARD_BUF (10%/40%) fusion into #28 (q=.10) & #29 (q=.08)
 *     across N7 & FULL QUAD, with 5k paired block bootstrap vs live #28 and live #29.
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
const zClip = (vs) => { const m = mean(vs), s = Math.max(1e-9, std(vs)); return vs.map((v) => clamp((v - m) / s, -3, 3)); };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { return (await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 })).stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function predV2(t, s) { const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]]; let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i]; return sig(z); }
function metrics(rs, ds) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, sr = std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0;
  const h1 = [], h2 = []; for (let i = 0; i < ds.length; i++) (ds[i] < '2024-01-01' ? h1 : h2).push(rs[i]);
  const sH = (a) => (std(a) > 0 ? mean(a) / std(a) * Math.sqrt(365) : 0);
  const sR = [...rs].sort((a, b) => a - b);
  return { e, cagr, dd, sr, cal: dd > 0 ? cagr / dd : 0, wD: sR[0] * 100, w5: mean(sR.slice(0, 5)) * 100, h1: sH(h1), h2: sH(h2) };
}
function pr(lbl, rs, ds, extra = '') {
  const m = metrics(rs, ds);
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < ds.length; i++) if (ds[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${m.e.toFixed(0).padStart(9)} | ${m.cagr.toFixed(0).padStart(3)}% | DD${m.dd.toFixed(1).padStart(4)}% | SR${m.sr.toFixed(2).padStart(5)} | Cal${m.cal.toFixed(2).padStart(5)} wD:${(m.wD.toFixed(1) + '%').padStart(6)} w5:${(m.w5.toFixed(1) + '%').padStart(6)} | H1:${m.h1.toFixed(2)} H2:${m.h2.toFixed(2)} | ${yr}${extra ? ' ' + extra : ''}`);
}
let seed = 155155; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function bootPair(lbl, ra, rb) {
  let wEq = 0, wSr = 0, wDd = 0; const N = ra.length, B = 14;
  for (let p = 0; p < 5000; p++) {
    let ea = 1, eb = 1, pka = 1, pkb = 1, dda = 0, ddb = 0, sa = 0, s2a = 0, sb = 0, s2b = 0;
    for (let kk = 0; kk < Math.ceil(N / B); kk++) {
      const i0 = Math.floor(rnd() * N);
      for (let j = 0; j < B && kk * B + j < N; j++) {
        const a = ra[(i0 + j) % N], b = rb[(i0 + j) % N];
        ea *= Math.max(0.01, 1 + a); eb *= Math.max(0.01, 1 + b);
        if (ea > pka) pka = ea; const da = (pka - ea) / pka; if (da > dda) dda = da;
        if (eb > pkb) pkb = eb; const db = (pkb - eb) / pkb; if (db > ddb) ddb = db;
        sa += a; s2a += a * a; sb += b; s2b += b * b;
      }
    }
    if (ea > eb) wEq++;
    if (sa / Math.sqrt(Math.max(1e-12, s2a - sa * sa / N)) > sb / Math.sqrt(Math.max(1e-12, s2b - sb * sb / N))) wSr++;
    if (dda < ddb) wDd++;
  }
  console.log(`  Boot (5k, B=14d) ${lbl.padEnd(36)}: P(Eq)=${(wEq / 50).toFixed(1)}%  P(SR)=${(wSr / 50).toFixed(1)}%  P(lowerDD)=${(wDd / 50).toFixed(1)}%`);
}

// === PART A: CARRY LONG_KILL ON vs OFF (#27 q=.10 & #29 q=.08) ===
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayMap = new Map(), fund1h = new Map(), fund8h = new Map(), fundDay = new Map();
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f)); if (!Array.isArray(arr) || arr.length < 40) continue;
  const dm = new Map(); for (const r of arr) dm.set(Math.floor(+r[0] / DAY) * DAY, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 });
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
const stblRaw = await readJson(path.join(CACHE, 'frontier_data/defillama_stables.json'));
const stblMap = new Map(); if (Array.isArray(stblRaw)) for (const [ts, v] of stblRaw) stblMap.set(Math.floor(+ts / DAY) * DAY, +v);
const stblChg30 = (dm0) => { const v1 = stblMap.get(dm0 - DAY), v0 = stblMap.get(dm0 - 31 * DAY); return v1 > 0 && v0 > 0 ? (v1 - v0) / v0 : null; };

const BASE_MS = Date.UTC(2021, 0, 1), END_MS = Date.UTC(2026, 10, 30, 23), N_H = Math.floor((END_MS - BASE_MS) / HOUR) + 1;
const symOhlc = new Map();
const ensure = (s) => { let a = symOhlc.get(s); if (!a) { a = new Float32Array(N_H * 4); symOhlc.set(s, a); } return a; };
const put = (a, ts, o, h, l, c) => { if (!(ts >= BASE_MS && ts <= END_MS && o > 0 && h > 0 && l > 0 && c > 0)) return; const hi = Math.floor((ts - BASE_MS) / HOUR) * 4; if (a[hi] === 0) { a[hi] = o; a[hi + 1] = h; a[hi + 2] = l; a[hi + 3] = c; } else { if (h > a[hi + 1]) a[hi + 1] = h; if (l < a[hi + 2]) a[hi + 2] = l; a[hi + 3] = c; } };
const d21 = path.join(CACHE, 'archive_2021_2024_1h/klines1h');
for (const f of (await fs.readdir(d21)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) { const a = ensure(f.replace('.json', '')), kl = await readJson(path.join(d21, f)); if (Array.isArray(kl)) for (const r of kl) put(a, +r[0], +r[1], +r[2], +r[3], +r[4]); }
const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
const zList = []; for (const { dir, months } of ZIPS) for (const f of await fs.readdir(dir)) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (m && months.includes(m[2]) && dayMap.has(m[1])) zList.push({ sym: m[1], fp: path.join(dir, f) }); }
for (let i = 0; i < zList.length; i += 24) await Promise.all(zList.slice(i, i + 24).map(async ({ sym, fp }) => { const csv = await unzipCsv(fp); if (!csv) return; const a = ensure(sym); for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','); put(a, +p[0], +p[1], +p[2], +p[3], +p[4]); } }));
for (const sub of ['token_scanner_2025_h2/klines15m', 'token_scanner_2026_h1/klines15m', 'unseen_2025_2026_listings/klines1h']) { const dr = path.join(CACHE, sub); for (const f of (await fs.readdir(dr)).filter((x) => x.endsWith('.json') && dayMap.has(x.replace('.json', '')))) { const a = ensure(f.replace('.json', '')), kl = await readJson(path.join(dr, f)); if (Array.isArray(kl)) for (const r of kl) put(a, +r[0], +r[1], +r[2], +r[3], +r[4]); } }
const syms = [...symOhlc.keys()], dfCache = new Map();
const getDF = (sym, dm0) => { const k = `${sym}|${dm0}`; if (dfCache.has(k)) return dfCache.get(k); const dm = dayMap.get(sym), fd = fundDay.get(sym), yb = dm?.get(dm0 - DAY); if (!yb || yb.qv < 3e6) { dfCache.set(k, null); return null; } let qv7 = 0, qn = 0, c3 = 0, n3 = 0, c14 = 0, n14 = 0; const cs = []; for (let i = 22; i >= 1; i--) { const b = dm.get(dm0 - i * DAY); if (!b) continue; cs.push(b.c); const cv = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : 0; if (i <= 3) { c3 += cv; n3++; } if (i <= 7) { qv7 += b.qv; qn++; } if (i <= 14) { c14 += cv; n14++; } } const f1d = fd?.get(dm0 - DAY); if (cs.length < 15 || f1d === undefined) { dfCache.set(k, null); return null; } const qAvg = qv7 / Math.max(1, qn); if (qAvg < 65e6) { dfCache.set(k, null); return null; } const n = cs.length, rets = []; for (let i = Math.max(1, n - 20); i < n; i++) rets.push((cs[i] - cs[i - 1]) / Math.max(1e-12, cs[i - 1])); const r7 = cs.length >= 8 ? (cs[n - 1] - cs[n - 8]) / Math.max(1e-12, cs[n - 8]) : 0; const o = { qv7: qAvg, rv20: Math.max(0.03, std(rets)), r7, f1d, c3: c3 / Math.max(1, n3), c14: c14 / Math.max(1, n14) }; dfCache.set(k, o); return o; };
const tTimes = []; for (let t = BASE_MS; t <= END_MS - 7 * HOUR; t += H8) tTimes.push(t);
const snaps = tTimes.map((t0) => { const dm0 = Math.floor(t0 / DAY) * DAY, hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4, list = []; for (const sym of syms) { const df = getDF(sym, dm0); if (!df) continue; if (!(symOhlc.get(sym)[hi0] > 0)) continue; const f8p1 = fund8h.get(sym)?.get(t0 - H8) ?? df.f1d / 3, f24Roll = f8p1 + (fund8h.get(sym)?.get(t0 - 2 * H8) ?? df.f1d / 3) + (fund8h.get(sym)?.get(t0 - 3 * H8) ?? df.f1d / 3); list.push({ sym, ...df, f8p1, f24Roll }); } return list; });

function simCore({
  q = 0.10, bufQ = 0.20, minQv = 65e6, maxRv = 0.18, lR7Floor = -0.35,
  lKillDrop = -0.25, lKillF8 = -0.005, sSL = 0.40, tpLadder = [[0.10, 0.5], [0.15, 0.5]],
  coolH = 48, stablesScaleNeg = 0.75, tpMode = 'nextOpen', fee = 0.0007, tpFee = 0.0007,
  slSlip = 0.0015, startEq = 10000, acCoef = 0, missFrac = 0, dropSyms = null,
} = {}) {
  const nSlots = 6, slots = Array.from({ length: nSlots }, () => []), cdUntil = new Map(), dailyRet = new Map(), symPnl = new Map();
  let eq = startEq, prevDayEq = startEq, nTP = 0, nSL = 0, nKill = 0;
  for (let ti = 0; ti < tTimes.length; ti++) {
    const t0 = tTimes[ti], dm0 = Math.floor(t0 / DAY) * DAY, slot = ti % nSlots;
    const cand = snaps[ti].filter((x) => x.qv7 >= minQv && (!dropSyms || !dropSyms.has(x.sym))).sort((a, b) => b.qv7 - a.qv7).slice(0, 75);
    let fSpread = 0;
    if (cand.length >= 10) {
      const zf8 = zClip(cand.map((x) => x.f8p1)), zf24 = zClip(cand.map((x) => x.f24Roll)), zc3 = zClip(cand.map((x) => x.c3)), zc14 = zClip(cand.map((x) => x.c14));
      for (let i = 0; i < cand.length; i++) cand[i].sc = -(0.5 * zf8[i] + 0.5 * zf24[i] - 0.60 * zc14[i] - 0.40 * zc3[i]);
      const fv = cand.map((x) => x.f24Roll).sort((a, b) => a - b); fSpread = mean(fv.slice(-Math.ceil(fv.length * 0.15))) - mean(fv.slice(0, Math.ceil(fv.length * 0.15)));
    }
    let scMult = clamp(fSpread / 0.0012, 0.5, 1.0);
    if (stablesScaleNeg < 1) { const sc30 = stblChg30(dm0); if (sc30 !== null && sc30 < 0) scMult *= stablesScaleNeg; }
    const byS = new Map(cand.map((x) => [x.sym, x])), prevLive = new Map();
    for (const p of slots[slot]) if (!p.closed && p.w > 1e-8) prevLive.set(`${p.side === 1 ? 'L' : 'S'}:${p.sym}`, p);
    const nxt = [];
    if (cand.length >= 10) {
      const ranked = [...cand].sort((a, b) => b.sc - a.sc), k = Math.max(3, Math.floor(ranked.length * q)), kb = Math.max(k, Math.floor(ranked.length * bufQ));
      const kL = new Set(ranked.slice(0, kb).map((x) => x.sym)), kS = new Set(ranked.slice(-kb).map((x) => x.sym));
      const ok = (sym, side) => { if ((cdUntil.get(`${side === 1 ? 'L' : 'S'}:${sym}`) || 0) > t0) return false; const x = byS.get(sym); if (!x || x.rv20 > maxRv) return false; if (side === 1 && x.r7 < lR7Floor) return false; return true; };
      const longs = [], shorts = [];
      for (const ky of prevLive.keys()) { const [sd, sm] = ky.split(':'); const o = byS.get(sm); if (!o || !ok(sm, sd === 'L' ? 1 : -1)) continue; if (sd === 'L' && kL.has(sm)) longs.push(o); if (sd === 'S' && kS.has(sm)) shorts.push(o); }
      for (const x of ranked) { if (longs.length >= k) break; if (!longs.some((y) => y.sym === x.sym) && ok(x.sym, 1)) longs.push(x); }
      for (let i = ranked.length - 1; i >= 0; i--) { const x = ranked[i]; if (shorts.length >= k) break; if (!shorts.some((y) => y.sym === x.sym) && ok(x.sym, -1)) shorts.push(x); }
      const wt = (x) => Math.max(0.25, Math.abs(x.sc)) ** 0.5 / x.rv20, lS = longs.reduce((s, x) => s + wt(x), 0), sS = shorts.reduce((s, x) => s + wt(x), 0), hi0 = Math.floor((t0 - BASE_MS) / HOUR) * 4;
      const addP = (x, side, sumW) => {
        const ky = `${side === 1 ? 'L' : 'S'}:${x.sym}`, w = scMult * (0.5 / nSlots) * (wt(x) / sumW), ePx = symOhlc.get(x.sym)[hi0] || 1, pv = prevLive.get(ky), dw = Math.abs(w - (pv ? pv.w : 0));
        eq -= dw * eq * fee; if (acCoef > 0 && dw > 0) eq -= dw * eq * acCoef * x.rv20 * Math.sqrt((dw * eq) / Math.max(1e6, x.qv7));
        const rgs = side === -1 ? tpLadder.map(([pc, fr]) => ({ tpPx: ePx * (1 - pc), w: w * fr, hit: false, pend: false })) : [];
        nxt.push({ sym: x.sym, side, w, ePx, curPx: ePx, slPx: side === -1 && sSL > 0 ? ePx * (1 + sSL) : 0, rgs, closed: false, pendKill: false, qv7: x.qv7, rv20: x.rv20 });
        prevLive.delete(ky);
      };
      if (lS > 0) for (const x of longs) addP(x, 1, lS);
      if (sS > 0) for (const x of shorts) addP(x, -1, sS);
    }
    for (const pv of prevLive.values()) { eq -= pv.w * eq * fee; if (acCoef > 0) eq -= pv.w * eq * acCoef * pv.rv20 * Math.sqrt((pv.w * eq) / Math.max(1e6, pv.qv7)); }
    slots[slot] = nxt;
    for (let h = 0; h < 8; h++) {
      const ts = t0 + h * HOUR, hi = Math.floor((ts - BASE_MS) / HOUR) * 4, dk = new Date(ts).toISOString().slice(0, 10), sEq = eq; let hPnl = 0;
      for (let s = 0; s < nSlots; s++) for (const p of slots[s]) {
        if (p.closed || p.w <= 1e-8) continue;
        const a = symOhlc.get(p.sym), o = a[hi], hiP = a[hi + 1], loP = a[hi + 2], cl = a[hi + 3]; if (!(o > 0)) continue;
        const fPay = (fund1h.get(p.sym)?.get(ts) || 0) * (1 - missFrac), fC = -p.side * p.w * fPay;
        if (p.pendKill) { const c = p.w * p.side * ((o - p.curPx) / p.curPx) - p.w * fee + fC; hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.closed = true; p.w = 0; nKill++; cdUntil.set(`L:${p.sym}`, ts + coolH * HOUR); continue; }
        let c = 0;
        if (p.side === -1 && tpMode === 'nextOpen') { for (const rg of p.rgs) if (!rg.hit && rg.pend && p.w > 1e-8) { const rw = Math.min(rg.w, p.w); c += rw * (-1) * ((o - p.curPx) / p.curPx) - rw * tpFee + rw * fPay; p.w -= rw; rg.hit = true; nTP++; } if (p.w <= 1e-8) { hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.closed = true; continue; } }
        if (p.side === -1 && p.slPx > 0 && hiP >= p.slPx) { const xp = Math.max(p.slPx, o) * (1 + slSlip); c += p.w * (-1) * ((xp - p.curPx) / p.curPx) - p.w * fee + p.w * fPay; hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.closed = true; p.w = 0; nSL++; cdUntil.set(`S:${p.sym}`, ts + coolH * HOUR); continue; }
        if (p.side === -1) { for (const rg of p.rgs) if (!rg.hit && p.w > 1e-8) { if (tpMode === 'wick' && loP <= rg.tpPx) { const rw = Math.min(rg.w, p.w); c += rw * (-1) * ((rg.tpPx - p.curPx) / p.curPx) - rw * tpFee + rw * fPay; p.w -= rw; rg.hit = true; nTP++; } else if (tpMode === 'nextOpen' && cl <= rg.tpPx) rg.pend = true; } if (p.w <= 1e-8) { hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.closed = true; continue; } }
        if (p.side === 1 && lKillDrop < 0 && (cl - p.ePx) / p.ePx <= lKillDrop && (fund8h.get(p.sym)?.get(ts - H8) || 0) < lKillF8) p.pendKill = true;
        c += p.w * p.side * ((cl - p.curPx) / p.curPx) - p.side * p.w * fPay;
        hPnl += c; symPnl.set(p.sym, (symPnl.get(p.sym) || 0) + c); p.curPx = cl;
      }
      eq = Math.max(10, sEq * Math.max(0.01, 1 + hPnl));
      if (new Date(ts + HOUR).getUTCHours() === 0) { dailyRet.set(dk, (eq - prevDayEq) / prevDayEq); prevDayEq = eq; }
    }
  }
  const ds = [...dailyRet.keys()].sort();
  return { ds, rs: ds.map((d) => dailyRet.get(d)), symPnl, nTP, nSL, nKill };
}

console.log('=== PART A: CARRY LONG_KILL ON vs OFF (A4 vs A3, BOTH #27 q=.10 AND #29 q=.08) ===');
const coreSets = {};
for (const [tag, q, bufQ] of [['q10', 0.10, 0.20], ['q08', 0.08, 0.18]]) {
  for (const [lkTag, lk] of [['LK_ON', -0.25], ['LK_OFF', 0]]) {
    const key = `${tag}_${lkTag}`;
    const rN = simCore({ q, bufQ, lKillDrop: lk });
    const rW = simCore({ q, bufQ, lKillDrop: lk, tpMode: 'wick', tpFee: 0.0003 });
    const rQ = simCore({ q, bufQ, lKillDrop: lk, fee: 0.0014, tpFee: 0.0014, slSlip: 0.03 });
    const rA = simCore({ q, bufQ, lKillDrop: lk, startEq: 1e6, acCoef: 0.7 });
    const rM = simCore({ q, bufQ, lKillDrop: lk, missFrac: 0.25 });
    const tS = [...rN.symPnl.entries()].sort((a, b) => b[1] - a[1]);
    const rE10 = simCore({ q, bufQ, lKillDrop: lk, dropSyms: new Set(tS.slice(0, 10).map((x) => x[0])) });
    const rE15 = simCore({ q, bufQ, lKillDrop: lk, dropSyms: new Set(tS.slice(0, 15).map((x) => x[0])) });
    const mW = metrics(rW.rs, rW.ds), mA = metrics(rA.rs, rA.ds), mQ = metrics(rQ.rs, rQ.ds), mM = metrics(rM.rs, rM.ds), m10 = metrics(rE10.rs, rE10.ds), m15 = metrics(rE15.rs, rE15.ds);
    pr(`${key} (N7)`, rN.rs, rN.ds, `| K=${rN.nKill} W3:$${(mW.e / 1e6).toFixed(2)}M/SR${mW.sr.toFixed(2)} AC1M:$${(mA.e / 1e3).toFixed(0)}k/SR${mA.sr.toFixed(2)} M25:$${(mM.e / 1e6).toFixed(2)}M Q2x:$${(mQ.e / 1e6).toFixed(2)}M/DD${mQ.dd.toFixed(1)}%/SR${mQ.sr.toFixed(2)} EX10:${m10.sr.toFixed(2)} EX15:${m15.sr.toFixed(2)}`);
    coreSets[key] = { rN, rW, rQ };
  }
}
bootPair('Carry q10 LK_OFF vs LK_ON (N7)', coreSets.q10_LK_OFF.rN.rs, coreSets.q10_LK_ON.rN.rs);
bootPair('Carry q10 LK_OFF vs LK_ON (QUAD)', coreSets.q10_LK_OFF.rQ.rs, coreSets.q10_LK_ON.rQ.rs);
bootPair('Carry q08 LK_OFF vs LK_ON (N7)', coreSets.q08_LK_OFF.rN.rs, coreSets.q08_LK_ON.rN.rs);
bootPair('Carry q08 LK_OFF vs LK_ON (QUAD)', coreSets.q08_LK_OFF.rQ.rs, coreSets.q08_LK_ON.rQ.rs);

const ds = coreSets.q10_LK_ON.rN.ds;
// Free carry OHLC RAM before loading Wallet A
symOhlc.clear(); snaps.length = 0; dfCache.clear();

// === PART B: WALLET A 20-SLOT PORTFOLIO & FUSION ABLATION ===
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
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex72 = null; const snaps2 = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav; const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) : Math.min(sl, o), pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100; if (!ex48) ex48 = { pxR, fAcc, bts, re: 'S' }; ex72 = { pxR, fAcc, bts, re: 'S' }; break; }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T' }; ex72 = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100;
        snaps2.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]);
        if (f === 48) ex48 = { pxR: curR, fAcc, bts, re: 'E' }; if (f === 72) ex72 = { pxR: curR, fAcc, bts, re: 'E' };
      }
      if (!ex48) continue;
      trs.push({ era, sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps: snaps2 });
    }
  }
  return trs;
}
async function load21() { const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json'))); const syms2 = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const ld = []; for (let i = 0; i < syms2.length; i += 25) { const ch = await Promise.all(syms2.slice(i, i + 25).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 180 && Array.isArray(fl) ? { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]])), '21-24'); }
async function loadH1() { const sm = new Map(); for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } } const syms2 = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort(); const agg1h = (csv) => { const mp = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }; const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; }; const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1h(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]); const ld = []; for (let i = 0; i < syms2.length; i += 12) { const ch = await Promise.all(syms2.slice(i, i + 12).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1h(kc)) bm.set(r[0], r); fl.push(...parseF(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 180 ? { sym, kl, fl } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, btcM, 'H1_25'); }
const [t21, tH1] = await Promise.all([load21(), loadH1()]);
const t18 = raw18.map((t) => ({ era: '18M_1m', sym: t.sym, ts: t.ts, code: t.code, e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) }, ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] }, ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] }, snaps: t.snaps }));
const allWa = [...t21, ...tH1, ...t18].sort((a, b) => a.ts - b.ts);

function prepWa({ tp40 = false, red72 = false, red72All = false, fsSoft = false, monSs = 0, trail = false, quad = false } = {}) {
  return allWa.map((t) => {
    const slDist = Math.max(2, t.e.slDistPct), fee = quad ? 0.62 : 0.12, slPen = quad ? 20 : 0;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = (re === 'S' ? Math.max(-100, t.ex48.pxR - slPen) : t.ex48.pxR) + t.ex48.fAcc - (re === 'T' ? 0.09 : fee), hit = false, mfe = 0, monEx = false;
    const unr = new Map();
    for (const sn of t.snaps) {
      if (sn[17] >= t.ex48.bts) break;
      unr.set(new Date(sn[17]).toISOString().slice(0, 10), Math.max(-100, sn[1] + sn[14] - fee * 0.5));
      if (sn[0] < 60 || sn[0] % 60 !== 0) continue;
      if (sn[2] > mfe) mfe = sn[2];
      if (tp40 && (t.code === 'CAPITULATION_FLIP' || t.code === 'STRONG_SHORT') && sn[1] >= 40) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
      if (trail && mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; monEx = true; break; }
      if (fsSoft && t.code === 'FLIP_SHORT' && sn[13] / slDist < 0.35) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; monEx = true; break; }
      if (monSs > 0 && t.code === 'STRONG_SHORT' && predV2(t, sn) >= monSs) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; monEx = true; break; }
    }
    if (!hit && re === 'E' && netR <= 0 && (red72All || (red72 && t.code !== 'STRONG_SHORT'))) {
      // Honest MTM between 48h and ex72!
      for (const sn of t.snaps) if (sn[17] >= t.ex48.bts && sn[17] <= t.ex72.bts) unr.set(new Date(sn[17]).toISOString().slice(0, 10), Math.max(-100, sn[1] + sn[14] - fee * 0.5));
      re = t.ex72.re; exTs = t.ex72.bts;
      netR = (re === 'S' ? Math.max(-100, t.ex72.pxR - slPen) : t.ex72.pxR) + t.ex72.fAcc - (re === 'T' ? 0.09 : fee);
    }
    return { ...t, exTs, netR: Math.max(-100, netR), slDist, unr, finalRe: re, monEx };
  });
}

function simPortfolio(res, coreRs, { maxOpen = 20, slotFrac = 0.05, buf = 0.10, uMax = 0.40, quad = false, standalone = false } = {}) {
  let eq = 10000, prevWc = standalone ? 0 : 1 - buf, prevEq = 10000, ti = 0, leakD = 0, maxExp = 0;
  let taken = 0, slotSkips = 0, capSkips = 0, cdSkips = 0, budSkips = 0, slTaken = 0, monTaken = 0, sumTakenR = 0;
  const open = [], act = new Set(), cd = new Map(), ch = [], drs = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { eq += open[i].m * open[i].netR / 100; cd.set(open[i].sym, open[i].exTs + 24 * HOUR); act.delete(open[i].sym); open.splice(i, 1); } };
  for (let di = 0; di < ds.length; di++) {
    const dk = ds[di], t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1; fl(t00);
    const nav00 = Math.max(10, eq + open.reduce((s, o) => s + o.lu, 0)), u00 = Math.min(1, open.reduce((s, o) => s + o.m, 0) / nav00);
    const wC = standalone ? 0 : 1 - Math.max(buf, Math.min(uMax, u00)), cN = nav00 * wC;
    if (!standalone) { eq -= Math.abs(wC - prevWc) * nav00 * (quad ? 0.0028 : 0.0014); prevWc = wC; }
    while (ti < res.length && res[ti].ts <= t24) {
      const t = res[ti++]; if (t.ts < t00) continue; fl(t.ts);
      if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts) { cdSkips++; continue; }
      if (open.length >= maxOpen) { slotSkips++; continue; }
      if (t.code === 'CAPITULATION_FLIP' && ch.filter((x) => t.ts - x <= DAY).length >= 2) { capSkips++; continue; }
      let mult = t.slDist < 15 ? 0.35 : (t.slDist >= 25 ? 1.45 : 1);
      if (t.code === 'CAPITULATION_FLIP') { if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40; const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR).length; mult *= rc <= 1 ? 1 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35)); }
      const rawM = nav00 * slotFrac * clamp(mult, 0.25, 1.80);
      const maxU = standalone ? nav00 : Math.min(nav00 * uMax, nav00 - cN);
      const avail = Math.max(0, maxU - open.reduce((s, o) => s + o.m, 0));
      const m = Math.min(rawM, avail); if (m < Math.max(8, rawM * 0.5)) { budSkips++; continue; }
      act.add(t.sym); open.push({ ...t, m, lu: 0 }); if (t.code === 'CAPITULATION_FLIP') ch.push(t.ts);
      taken++; sumTakenR += t.netR; if (!t.monEx && t.finalRe === 'S') slTaken++; if (t.monEx) monTaken++;
    }
    const exp = (cN + open.reduce((s, o) => s + o.m, 0)) / nav00; if (exp > maxExp) maxExp = exp; if (exp > 1.0001) leakD++;
    fl(t24); if (!standalone) eq += cN * (coreRs[di] || 0);
    let unr = 0; for (const o of open) { const u = o.unr.get(dk); if (u !== undefined) o.lu = o.m * u / 100; unr += o.lu; }
    const ne = Math.max(10, eq + unr); drs.push((ne - prevEq) / prevEq); prevEq = ne;
  }
  return { drs, maxExp, leakD, taken, slotSkips, capSkips, cdSkips, budSkips, avgR: taken ? sumTakenR / taken : 0, slPct: taken ? slTaken / taken * 100 : 0, monTaken };
}

const WA_CFGS = [
  ['W0. PURE 48h (no TP40/mon/R72)', {}],
  ['W1. FIX40 only (TP40, no mon/R72)', { tp40: true }],
  ['W2. FIX40 + RED72 ONLY (0 cuts!)', { tp40: true, red72: true }],
  ['W3. FIX40 + RED72 + FS_SOFT35', { tp40: true, red72: true, fsSoft: true }],
  ['W4. +FS_SOFT35 + TRAIL50/20', { tp40: true, red72: true, fsSoft: true, trail: true }],
  ['W5. +FS_SOFT35 + MonV2 SS>=0.55', { tp40: true, red72: true, fsSoft: true, monSs: 0.55 }],
  ['W6. #28 COMBO (ALL 4)', { tp40: true, red72: true, fsSoft: true, monSs: 0.55, trail: true }],
  ['W7. FIX40 + RED72_ALL (incl SS)', { tp40: true, red72All: true }],
];

console.log('\n=== PART B1: STANDALONE WALLET A (`20s, 5%`, `maxExp <= 1.0000x`, FULL 0..72h MTM DD) ===');
const saRes = {}, saQRes = {};
for (const [nm, cfg] of WA_CFGS) {
  const r = simPortfolio(prepWa(cfg), null, { standalone: true, maxOpen: 20, slotFrac: 0.05 });
  const rQ = simPortfolio(prepWa({ ...cfg, quad: true }), null, { standalone: true, maxOpen: 20, slotFrac: 0.05, quad: true });
  pr(nm, r.drs, ds, `| n=${r.taken} avg=${r.avgR >= 0 ? '+' : ''}${r.avgR.toFixed(2)}% SL=${r.slPct.toFixed(1)}% mon=${r.monTaken} sk(sl/bd/cd)=${r.slotSkips}/${r.budSkips}/${r.cdSkips} Q2x:$${metrics(rQ.drs, ds).e.toFixed(0)}/SR${metrics(rQ.drs, ds).sr.toFixed(2)}`);
  saRes[nm] = r; saQRes[nm] = rQ;
}
console.log(`  INVARIANT AUDIT (Standalone W2): maxExp=${saRes['W2. FIX40 + RED72 ONLY (0 cuts!)'].maxExp.toFixed(4)}x, leakD=${saRes['W2. FIX40 + RED72 ONLY (0 cuts!)'].leakD}`);
bootPair('SA W2 (RED72) vs W6 (ALL 4)', saRes['W2. FIX40 + RED72 ONLY (0 cuts!)'].drs, saRes['W6. #28 COMBO (ALL 4)'].drs);
bootPair('SA W3 (R72+FS) vs W6 (ALL 4)', saRes['W3. FIX40 + RED72 + FS_SOFT35'].drs, saRes['W6. #28 COMBO (ALL 4)'].drs);
bootPair('SA W4 (no MonV2) vs W6 (ALL 4)', saRes['W4. +FS_SOFT35 + TRAIL50/20'].drs, saRes['W6. #28 COMBO (ALL 4)'].drs);
bootPair('SA W5 (no TRAIL) vs W6 (ALL 4)', saRes['W5. +FS_SOFT35 + MonV2 SS>=0.55'].drs, saRes['W6. #28 COMBO (ALL 4)'].drs);

console.log('\n=== PART B2: SINGLE-BALANCE FUSION `#28` (`A20 + q=.10`, `buf=10/u=40`, `0% V5`, N7 & FULL QUAD) ===');
const fus28 = {}, fus28Q = {};
for (const [lkTag, core] of [['LK_ON', coreSets.q10_LK_ON], ['LK_OFF', coreSets.q10_LK_OFF]]) {
  for (const [wTag, wNm] of [['W0', 'W0. PURE 48h (no TP40/mon/R72)'], ['W1', 'W1. FIX40 only (TP40, no mon/R72)'], ['W2', 'W2. FIX40 + RED72 ONLY (0 cuts!)'], ['W3', 'W3. FIX40 + RED72 + FS_SOFT35'], ['W4', 'W4. +FS_SOFT35 + TRAIL50/20'], ['W5', 'W5. +FS_SOFT35 + MonV2 SS>=0.55'], ['W6', 'W6. #28 COMBO (ALL 4)']]) {
    const cfg = WA_CFGS.find((x) => x[0] === wNm)[1];
    const lbl = `#28 ${lkTag} + ${wTag}`;
    const r = simPortfolio(prepWa(cfg), core.rN.rs, { maxOpen: 20, slotFrac: 0.05 });
    const rQ = simPortfolio(prepWa({ ...cfg, quad: true }), core.rQ.rs, { maxOpen: 20, slotFrac: 0.05, quad: true });
    const mQ = metrics(rQ.drs, ds);
    pr(lbl, r.drs, ds, `| exp=${r.maxExp.toFixed(4)}x sk=${r.slotSkips}/${r.budSkips} Q2x:$${(mQ.e / 1e6).toFixed(2)}M/DD${mQ.dd.toFixed(1)}%/SR${mQ.sr.toFixed(2)}`);
    fus28[lbl] = r; fus28Q[lbl] = rQ;
  }
}
const b28 = fus28['#28 LK_ON + W6'].drs, b28Q = fus28Q['#28 LK_ON + W6'].drs;
for (const cand of ['#28 LK_ON + W2', '#28 LK_ON + W3', '#28 LK_OFF + W6', '#28 LK_OFF + W3', '#28 LK_OFF + W2']) {
  bootPair(`${cand} vs #28 (N7)`, fus28[cand].drs, b28);
  bootPair(`${cand} vs #28 (QUAD)`, fus28Q[cand].drs, b28Q);
}

console.log('\n=== PART B3: SINGLE-BALANCE FUSION `#29` (`A20 + UNION-A q=.08`, `buf=10/u=40`, N7 & FULL QUAD) ===');
const fus29 = {}, fus29Q = {};
for (const [lkTag, core] of [['LK_ON', coreSets.q08_LK_ON], ['LK_OFF', coreSets.q08_LK_OFF]]) {
  for (const [wTag, wNm] of [['W2', 'W2. FIX40 + RED72 ONLY (0 cuts!)'], ['W3', 'W3. FIX40 + RED72 + FS_SOFT35'], ['W6', 'W6. #28 COMBO (ALL 4)']]) {
    const cfg = WA_CFGS.find((x) => x[0] === wNm)[1];
    const lbl = `#29 ${lkTag} + ${wTag}`;
    const r = simPortfolio(prepWa(cfg), core.rN.rs, { maxOpen: 20, slotFrac: 0.05 });
    const rQ = simPortfolio(prepWa({ ...cfg, quad: true }), core.rQ.rs, { maxOpen: 20, slotFrac: 0.05, quad: true });
    const mQ = metrics(rQ.drs, ds);
    pr(lbl, r.drs, ds, `| Q2x:$${(mQ.e / 1e6).toFixed(2)}M/DD${mQ.dd.toFixed(1)}%/SR${mQ.sr.toFixed(2)}`);
    fus29[lbl] = r; fus29Q[lbl] = rQ;
  }
}
const b29 = fus29['#29 LK_ON + W6'].drs, b29Q = fus29Q['#29 LK_ON + W6'].drs;
for (const cand of ['#29 LK_ON + W2', '#29 LK_ON + W3', '#29 LK_OFF + W6', '#29 LK_OFF + W3', '#29 LK_OFF + W2']) {
  bootPair(`${cand} vs #29 (N7)`, fus29[cand].drs, b29);
  bootPair(`${cand} vs #29 (QUAD)`, fus29Q[cand].drs, b29Q);
}

console.log('\n=== PART B4: SUB-ERA CHECK ON `18M 1m` (`2025-07 → 2026-11`), `H1 2025`, & `2021–2024` (STANDALONE W0/W1/W2/W3/W6) ===');
for (const [eraLbl, lo, hi] of [['2021-2024 1h', '2021-01-01', '2024-12-31'], ['H1 2025 1h', '2025-01-01', '2025-06-30'], ['18M 1m (Jul25+)', '2025-07-01', '2026-11-30']]) {
  const idx = []; for (let i = 0; i < ds.length; i++) if (ds[i] >= lo && ds[i] <= hi) idx.push(i);
  const sDs = idx.map((i) => ds[i]);
  console.log(`  -- ${eraLbl} (${idx.length}d) --`);
  for (const wNm of ['W0. PURE 48h (no TP40/mon/R72)', 'W1. FIX40 only (TP40, no mon/R72)', 'W2. FIX40 + RED72 ONLY (0 cuts!)', 'W3. FIX40 + RED72 + FS_SOFT35', 'W6. #28 COMBO (ALL 4)', 'W7. FIX40 + RED72_ALL (incl SS)']) {
    const rs = idx.map((i) => saRes[wNm].drs[i]);
    const m = metrics(rs, sDs);
    console.log(`     ${wNm.padEnd(36)} | $${m.e.toFixed(0).padStart(7)} (${((m.e / 10000 - 1) * 100).toFixed(0).padStart(4)}%) | DD ${m.dd.toFixed(1).padStart(4)}% | SR ${m.sr.toFixed(2)}`);
  }
}
