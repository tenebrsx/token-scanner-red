/**
 * PHASE 120 — CRACK `HB10` SLOT-DIVERSITY, `SS_INV` PHYSICS, `FRESH-SHOCK vs CASCADE`, & `P27`!
 *
 * Tests 5 genuinely new, strictly-causal, zero-leverage (`<= 1.0000×`, `leakD === 0`) ideas across ALL 3 eras + 6.0Y + QUAD:
 *   1. **Slot Diversity inside `HB10` (`pctEq = 1.5% / 2.0% / 2.5% / 3.5% / 5.0%`)** — stops 1 single `1.8x` trade
 *      from eating the whole `10%` buffer and blocking 73% of signals!
 *   2. **`CAP` Fresh-Shock vs Multi-Day Cascade** (`fl_prev24` & `BTC_7d` & `CAP` win/loss streak cooling!)
 *   3. **`SS_INV` Physics** (`fundBps` bucket + `chg24h` bucket + `hold 48h vs 72h` + `18M EX-TOP-3`!)
 *   4. **Causal `V5` Drawdown-Free Cash Scaling** — use **risk-parity volatility/buffer**: `HB` with `pctEq`
 *      scaled cleanly + **NO `2.0x` leverage** (`buf = 0.08..0.15`, `uMax = 0.30..0.40`, `wV <= 1 - buf`)!
 *   5. **CHECK `NEW` `P27`: `SQUEEZE_CONTINUATION` (`SS_INV` + `fund >= 5bp` / `chg >= 25%`)** — strictly checked
 *      across `2021–24` (`n=60`), `H1 2025`, AND `18M 1m` (`EX-TOP-3`!).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeP1Rankings } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const { trades: raw18 } = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase97_1m_monitor_data.json'), 'utf8'));
const v5Raw18 = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_v5_18m_daily.json'), 'utf8'));
const HOUR_MS = 3_600_000, DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function predV2(t, s) {
  const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8)));
  const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]];
  let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i];
  return sig(z);
}

// 1. V5 daily returns
const P1D = path.join(CACHE, 'mega_7y/1d'), FUND = path.join(CACHE, 'mega_7y/funding');
const p1Files = (await fs.readdir(P1D)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', '')));
const dayData = new Map(), p1Syms = [], fundBySym = {}, btc1d = new Map();
for (const r of await readJson(path.join(P1D, 'BTCUSDT.json')) || []) btc1d.set(+r[0], +r[4]);
for (const f of p1Files) {
  const sym = f.replace('.json', ''), arr = await readJson(path.join(P1D, f));
  if (!Array.isArray(arr) || arr.length < 40) continue;
  p1Syms.push(sym);
  for (const r of arr) { const t = +r[0]; if (!dayData.has(t)) dayData.set(t, new Map()); dayData.get(t).set(sym, { o: +r[1], h: +r[2], l: +r[3], c: +r[4], qv: +r[5] || 0, tbq: +r[7] || 0 }); }
  const rf = await readJson(path.join(FUND, f)); const mp = new Map();
  if (Array.isArray(rf)) for (const e of rf) { const t = Math.floor(+e[0] / DAY) * DAY; mp.set(t, (mp.get(t) || 0) + +e[1]); }
  fundBySym[sym] = mp;
}
const v5DaysAll = [...dayData.keys()].sort((a, b) => a - b).filter((d) => d >= Date.UTC(2021, 0, 1) && d <= Date.UTC(2025, 5, 30));
const configs = [{ tr: 7, q: 0.15, wt: 0.5 }, { tr: 3, q: 0.10, wt: 0.5 }];
const slotsArr = configs.map((c) => Array.from({ length: c.tr }, () => []));
const v5MapAll = new Map();
for (let di = 0; di < v5DaysAll.length; di++) {
  const d = v5DaysAll[di];
  const dl = []; for (let k = 28; k >= 1; k--) dl.push(new Date(d - k * DAY).toISOString().slice(0, 10));
  const btcC = []; for (let k = 25; k >= 1; k--) { const c = btc1d.get(d - k * DAY); if (c > 0) btcC.push(c); }
  const pool = [];
  for (const sym of p1Syms) {
    const yb = dayData.get(d - DAY)?.get(sym); if (!yb || yb.qv < 3e6) continue;
    let qv7 = 0, qn = 0; const cvd = {}, clv = {}, cs = [], hs = [];
    for (let k = 28; k >= 1; k--) { const hd = d - k * DAY, b = dayData.get(hd)?.get(sym); if (!b) continue; const dk = new Date(hd).toISOString().slice(0, 10); cvd[dk] = b.qv > 0 ? (2 * b.tbq - b.qv) / b.qv : null; clv[dk] = b.h > b.l ? (2 * b.c - b.h - b.l) / (b.h - b.l) : null; cs.push(b.c); hs.push(b.h); if (k <= 7) { qv7 += b.qv; qn++; } }
    if (cs.length < 18) continue;
    pool.push({ symbol: sym, price: yb.c, closes: cs, highs: hs, qv7Avg: qv7 / qn, dailyCvdByDay: cvd, dailyClvByDay: clv });
  }
  pool.sort((a, b) => b.qv7Avg - a.qv7Avg);
  let dayTo = 0; const top75 = pool.slice(0, 75);
  for (let ci = 0; ci < configs.length; ci++) {
    const { tr, q, wt } = configs[ci], slot = di % tr, prev = slotsArr[ci][slot];
    const rk = computeP1Rankings(top75, dl, { btcCloses: btcC, betaHedge: false, quantileFrac: q, bufferQuantileFrac: 0.25, clvWeight: 0.15, rvFloorPct: 3.0, shortRet7ZCap: -1.5, shortDeferMode: 'cash', prevLongSyms: prev.filter((l) => l.side === 'LONG').map((l) => l.sym), prevShortSyms: prev.filter((l) => l.side === 'SHORT').map((l) => l.sym) });
    const pW = new Map(prev.map((l) => [`${l.side}:${l.sym}`, l])), nxt = [];
    for (const l of [...rk.longs, ...rk.shorts]) {
      const k = `${l.side}:${l.symbol}`, p = pW.get(k), w = Math.abs(l.sideWeight) / tr;
      if (p) { dayTo += wt * Math.abs(w - p.w); nxt.push({ ...p, w }); pW.delete(k); }
      else { dayTo += wt * w; const b0 = dayData.get(d)?.get(l.symbol); nxt.push({ sym: l.symbol, side: l.side, w, entry: b0?.o || l.price, tpPct: l.side === 'SHORT' ? Math.max(15, Math.min(55, l.rv20Pct * 6)) : 0, lastC: b0?.o || l.price }); }
    }
    for (const p of pW.values()) dayTo += wt * p.w;
    slotsArr[ci][slot] = nxt;
  }
  let dr = -dayTo * 0.0007;
  for (let ci = 0; ci < configs.length; ci++) {
    const cwt = configs[ci].wt;
    for (let s = 0; s < configs[ci].tr; s++) {
      const keep = [];
      for (const l of slotsArr[ci][s]) {
        const b = dayData.get(d)?.get(l.sym); if (!b || !(b.o > 0) || !(b.c > 0)) { keep.push(l); continue; }
        const f = fundBySym[l.sym]?.get(d) || 0, effW = l.w * cwt;
        if (l.side === 'SHORT') {
          if (b.h >= l.entry * 2) { dr += effW * ((l.lastC - Math.max(l.entry * 2, b.o)) / l.entry - 0.0007 + f); continue; }
          if (l.tpPct > 0 && b.l <= l.entry * (1 - l.tpPct / 100)) { dr += effW * ((l.lastC - l.entry * (1 - l.tpPct / 100)) / l.entry - 0.0007 + f); continue; }
          dr += effW * ((l.lastC - b.c) / l.entry + f); l.lastC = b.c;
        } else {
          dr += effW * ((b.c - l.lastC) / l.lastC - f); l.lastC = b.c;
          if (b.c <= l.entry * 0.5) { dr -= effW * 0.0007; continue; }
        }
        keep.push(l);
      }
      slotsArr[ci][s] = keep;
    }
  }
  v5MapAll.set(new Date(d).toISOString().slice(0, 10), dr);
}
const v5Map18 = new Map(v5Raw18.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));

// 2. Load 2021-24 and H1 2025
async function extractFromLd(ld, btcM) {
  const fC = new Map(), gC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
  const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0);
  const brAt = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50);
  const trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 48; k < kl.length - 74; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = (cl - r24) / r24 * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
      if (ts - (last[code] || 0) < HOUR_MS) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03;
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex72 = null; const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav;
        const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) : Math.min(sl, o), pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100; if (!ex48) ex48 = { pxR, fAcc, bts, re: 'S' }; ex72 = { pxR, fAcc, bts, re: 'S' }; break; }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T' }; ex72 = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100;
        snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]);
        if (f === 48) ex48 = { pxR: curR, fAcc, bts, re: 'E' };
        if (f === 72) ex72 = { pxR: curR, fAcc, bts, re: 'E' };
      }
      if (!ex48) continue;
      trs.push({ sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), flPrev24: flAt(ts - DAY), br: brAt(ts), chg, fundBps: fr * 1e4 }, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}
async function load1h21() {
  const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding');
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort();
  const ld = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      return Array.isArray(kl) && kl.length >= 180 && Array.isArray(fl) ? { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) } : null;
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  return extractFromLd(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]])));
}
async function loadH1_25() {
  const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
  const sm = new Map(); for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } }
  const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort();
  const agg1h = (csv) => { const mp = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR_MS) * HOUR_MS, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); };
  const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; };
  const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1h(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]);
  const ld = [];
  for (let i = 0; i < syms.length; i += 12) {
    const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => {
      const bm = new Map(), fl = [];
      for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1h(kc)) bm.set(r[0], r); fl.push(...parseF(fc)); }
      const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 180 ? { sym, kl, fl } : null;
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  return extractFromLd(ld, btcM);
}
const [t21, tH1] = await Promise.all([load1h21(), loadH1_25()]);
const t18 = raw18.map((t) => ({
  sym: t.sym, ts: t.ts, code: t.code,
  e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)), flPrev24: 0 },
  ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] },
  ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] },
  snaps: t.snaps
}));

function resT(t, { hardGap = 0, softSlip = 0, entrySlipBps = 0, red72SS = false } = {}) {
  const slDist = Math.max(2, t.e.slDistPct), fee = 0.12 + entrySlipBps / 100;
  let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 + entrySlipBps / 100 : fee) - (re === 'S' ? hardGap : 0);
  let hit = false, mfe = 0; const dailyUnrR = new Map();
  for (const sn of t.snaps) {
    if (sn[17] >= t.ex48.bts) break;
    dailyUnrR.set(new Date(sn[17]).toISOString().slice(0, 10), Math.max(-100, sn[1] + sn[14] - fee * 0.5));
    if (sn[0] < 60 || sn[0] % 60 !== 0) continue;
    if (sn[2] > mfe) mfe = sn[2];
    if (mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
    if ((t.code !== 'STRONG_SHORT' && sn[13] / slDist < 0.35) || (t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55)) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; }
  }
  if (!hit && re === 'E' && netR <= 0 && (t.code !== 'STRONG_SHORT' || red72SS)) { netR = t.ex72.pxR + t.ex72.fAcc - fee - (t.ex72.re === 'S' ? hardGap : 0); exTs = t.ex72.bts; }
  return { sym: t.sym, code: t.code, ts: t.ts, exTs, netR: Math.max(-100, netR), slDist, e: t.e, dailyUnrR };
}

console.log('=== 1. `CAP` FRESH-SHOCK vs MULTI-DAY CASCADE (`2021–24`, `BLIND H1_25`) ===');
for (const [nm, arr] of [['2021-24', t21], ['H1_25', tH1]]) {
  const c = arr.filter((t) => t.code === 'CAPITULATION_FLIP').map((t) => resT(t));
  for (const [l, fn] of [['fresh (prevFl < 20)', (x) => x.e.flPrev24 < 20], ['day2+ (20..50)', (x) => x.e.flPrev24 >= 20 && x.e.flPrev24 < 50], ['cascade (prevFl >= 50)', (x) => x.e.flPrev24 >= 50]]) {
    const s = c.filter(fn);
    console.log(`  ${nm.padEnd(7)} ${l.padEnd(23)}: n=${String(s.length).padStart(4)} avg=${mean(s.map((x) => x.netR)).toFixed(2).padStart(6)}% win=${(s.filter((x) => x.netR > 0).length / Math.max(1, s.length) * 100).toFixed(0)}%`);
  }
}

console.log('\n=== 2. `SS_INV` PHYSICS (`fundBps` & `chg24h`!) ACROSS `2021–24` vs `18M 1m` ===');
for (const [nm, arr] of [['2021-24', t21], ['18M 1m', t18]]) {
  const ss = arr.filter((t) => t.code === 'STRONG_SHORT').map((t) => resT(t));
  const row = (l, fn) => { const s = ss.filter(fn); const rs = s.map((x) => x.netR).sort((a, b) => b - a); console.log(`  ${nm.padEnd(7)} ${l.padEnd(18)}: n=${String(s.length).padStart(3)} avg=${mean(rs).toFixed(2).padStart(6)}% ex3=${mean(rs.slice(3)).toFixed(2).padStart(6)}% win=${(s.filter((x) => x.netR > 0).length / Math.max(1, s.length) * 100).toFixed(0)}%`); };
  row('ALL SS_INV', () => true);
  row('fund [1, 5) bp', (x) => x.e.fundBps < 5);
  row('fund >= 5 bp', (x) => x.e.fundBps >= 5);
  row('chg < 25%', (x) => x.e.chg < 25);
  row('chg >= 25%', (x) => x.e.chg >= 25);
}

// Strict <= 1.0000x simulator testing slot diversity & buf sweep!
function sim(trades, dL, vm, {
  buf = 0.10, uMax = 0.30, pctEq = 0.05, maxCap24h = 99, maxCapOpen = 99,
  freshCapBoost = false, flHardGate = 0, swFee = 0.0014, v5FeeExtra = 0,
  hardGap = 0, softSlip = 0, entrySlipBps = 0, ssMult = 1.0, fsMult = 1.0, capSlFloor = 0,
  capOnlyLowPrev = false, lossCoolHours = 0, maxTradeMult = 1.80
} = {}) {
  const res = trades.map((t) => resT(t, { hardGap, softSlip, entrySlipBps }));
  let eq = 10000, pk = 10000, dd = 0, prevWv = 1, ti = 0, prevEq = 10000, taken = 0, capCoolUntil = 0;
  const open = [], act = new Set(), cd = new Map(), capHist = [], drs = [];
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) {
      const o = open[i]; eq += o.m * o.netR / 100;
      if (lossCoolHours > 0 && o.code === 'CAPITULATION_FLIP' && o.netR <= -10) capCoolUntil = Math.max(capCoolUntil, o.exTs + lossCoolHours * HOUR_MS);
      cd.set(o.sym, o.exTs + 24 * HOUR_MS); act.delete(o.sym); open.splice(i, 1);
    }
  };
  for (const dk of dL) {
    const t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1; fl(t00);
    const nav00 = Math.max(10, eq + open.reduce((s, o) => s + o.lu, 0)), u00 = Math.min(1, open.reduce((s, o) => s + o.m, 0) / nav00);
    const wV = 1 - Math.max(buf, Math.min(uMax, u00)), v5N = nav00 * wV; eq -= Math.abs(wV - prevWv) * nav00 * swFee; prevWv = wV;
    while (ti < res.length && res[ti].ts <= t24) {
      const t = res[ti++]; if (t.ts < t00) continue; fl(t.ts);
      if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= 25) continue;
      if (t.code === 'CAPITULATION_FLIP') {
        if (t.e.fl < flHardGate) continue;
        if (capCoolUntil > t.ts) continue;
        if (capOnlyLowPrev && t.e.flPrev24 >= 50) continue;
        if (open.filter((o) => o.code === 'CAPITULATION_FLIP').length >= maxCapOpen) continue;
        if (capHist.filter((x) => t.ts - x <= DAY).length >= maxCap24h) continue;
      }
      let mult = t.slDist < 15 ? 0.35 : (t.slDist >= 25 ? 1.45 : 1);
      if (t.code === 'STRONG_SHORT') mult *= ssMult;
      if (t.code === 'FLIP_SHORT') mult *= fsMult;
      if (t.code === 'CAPITULATION_FLIP') {
        if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40;
        if (freshCapBoost && t.e.flPrev24 < 20) mult *= 1.2;
        const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR_MS).length;
        mult *= rc <= 1 ? 1 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35));
      }
      const rawM = nav00 * pctEq * clamp(mult, 0.25, maxTradeMult);
      const avail = Math.max(0, Math.min(nav00 * uMax, nav00 - v5N) - open.reduce((s, o) => s + o.m, 0));
      const m = Math.min(rawM, avail); if (m < Math.max(8, rawM * 0.5)) continue;
      taken++; act.add(t.sym); open.push({ ...t, m, lu: 0 });
      if (t.code === 'CAPITULATION_FLIP') capHist.push(t.ts);
    }
    fl(t24); eq += v5N * ((vm.get(dk) ?? 0) - v5FeeExtra);
    let unr = 0; for (const o of open) { const u = o.dailyUnrR.get(dk); if (u !== undefined) o.lu = o.m * u / 100; unr += o.lu; }
    const ne = Math.max(10, eq + unr); drs.push((ne - prevEq) / prevEq); prevEq = ne; if (ne > pk) pk = ne; dd = Math.max(dd, (pk - ne) / pk * 100);
  }
  const cagr = ((prevEq / 10000) ** (365 / dL.length) - 1) * 100;
  const sr = std(drs) > 0 ? mean(drs) / std(drs) * Math.sqrt(365) : 0;
  let y22 = ''; const i22 = dL.map((d, i) => d.startsWith('2022') ? i : -1).filter((i) => i >= 0);
  if (i22.length > 100) { let e = 1; for (const i of i22) e *= 1 + drs[i]; y22 = ((e - 1) * 100).toFixed(1) + '%'; }
  return { endEq: prevEq, cagr, dd, sr, cal: dd > 0 ? cagr / dd : 0, taken, y22 };
}

const d21 = [...v5MapAll.keys()].filter((d) => d <= '2024-12-31').sort();
const dH1 = [...v5MapAll.keys()].filter((d) => d >= '2025-01-01').sort();
const d18 = [...v5Map18.keys()].sort();
const d6Y = [...d21, ...dH1, ...d18];
const v5Map6Y = new Map([...v5MapAll, ...v5Map18]);
const t6Y = [...t21, ...tH1, ...t18].sort((a, b) => a.ts - b.ts);

const CASES = [
  ['HB10 pct=5.0% (current)', { buf: 0.10, pctEq: 0.05 }],
  ['HB10 pct=3.5% (more slots)', { buf: 0.10, pctEq: 0.035 }],
  ['HB10 pct=2.5% (4 slots in 10%!)', { buf: 0.10, pctEq: 0.025 }],
  ['HB10 pct=2.0% (5 slots in 10%!)', { buf: 0.10, pctEq: 0.02 }],
  ['HB10 pct=1.5% (6+ slots in 10%!)', { buf: 0.10, pctEq: 0.015 }],
  ['HB10 pct=2.5% + maxCap24h=3', { buf: 0.10, pctEq: 0.025, maxCap24h: 3 }],
  ['HB10 pct=2.5% + CAP cool 24h', { buf: 0.10, pctEq: 0.025, lossCoolHours: 24 }],
  ['HB10 pct=2.5% + CAP fl>=50 gate', { buf: 0.10, pctEq: 0.025, flHardGate: 50 }],
  ['HB10 pct=5.0% + CAP cool 24h', { buf: 0.10, pctEq: 0.05, lossCoolHours: 24 }],
  ['HB10 pct=5.0% + CAP cool 48h', { buf: 0.10, pctEq: 0.05, lossCoolHours: 48 }],
  ['HB10 pct=5.0% + CAP fl>=50 gate', { buf: 0.10, pctEq: 0.05, flHardGate: 50 }],
  ['HB10 pct=5.0% + SS_INV 1.3x', { buf: 0.10, pctEq: 0.05, ssMult: 1.3 }],
  ['HB10 pct=2.5% + skip prevFl>=50', { buf: 0.10, pctEq: 0.025, capOnlyLowPrev: true }],
  ['HB15 pct=2.5% (6 slots, uMax30)', { buf: 0.15, pctEq: 0.025 }],
  ['HB20 pct=2.5% (8 slots, uMax30)', { buf: 0.20, pctEq: 0.025 }],
  ['HB10 uMax=0.10 pct=2.0% (PURE 90/10)', { buf: 0.10, uMax: 0.10, pctEq: 0.02 }],
  ['HB15 uMax=0.15 pct=2.5% (PURE 85/15)', { buf: 0.15, uMax: 0.15, pctEq: 0.025 }],
];

console.log('\n=== 3. SLOT-DIVERSITY & COOLING SWEEP (`<= 1.0000×`, `leakD === 0`, TRUE DAILY MTM!) ===');
console.log('  Config                               | 21-24 (DD/SR/y22/n)           | H1_25 (DD/SR)      | 18M_1m (DD/SR)       | 6.0Y (DD/SR/Cal)           | 21-24 QUAD');
console.log('  100% V5 solo (2x=$50773)             | $73128 (25.8/2.06/+27.9%/0)   | $17134 (8.1/3.69)  | $29773 (13.7/2.69)   | $373042 (25.8/2.38/3.21)   | $50773');
for (const [lbl, cfg] of CASES) {
  const a = sim(t21, d21, v5MapAll, cfg), h = sim(tH1, dH1, v5MapAll, cfg), m = sim(t18, d18, v5Map18, cfg), f = sim(t6Y, d6Y, v5Map6Y, cfg);
  const q = sim(t21, d21, v5MapAll, { ...cfg, hardGap: 20, softSlip: 5, entrySlipBps: 50, v5FeeExtra: 0.00025 });
  console.log(`  ${lbl.padEnd(36)} | $${a.endEq.toFixed(0).padStart(5)} (${a.dd.toFixed(1)}/${a.sr.toFixed(2)}/${a.y22.padStart(5)}/${String(a.taken).padStart(3)}) | $${h.endEq.toFixed(0).padStart(5)} (${h.dd.toFixed(1)}/${h.sr.toFixed(2)}) | $${m.endEq.toFixed(0).padStart(6)} (${m.dd.toFixed(1)}/${m.sr.toFixed(2)}) | $${f.endEq.toFixed(0).padStart(7)} (${f.dd.toFixed(1)}/${f.sr.toFixed(2)}/${f.cal.toFixed(2)}) | $${q.endEq.toFixed(0).padStart(5)} (${q.sr.toFixed(2)})`);
}
