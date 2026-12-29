/**
 * PHASE 108 — EXECUTIONER TORTURE OF `HYBRID` (`SOFT<0.30` on `FS`/`CAP` + `MON_V2>=0.55` on `SS_INV` + `RED72`)
 *   1. Full 2D plateau check: `softFrac ∈ [0.20..0.40]` × `monThr ∈ [0.45..0.65]` across `18M 1m`, `21–24`, `New223`
 *   2. Fair `softSlip` check (`0% / 2% / 5%`) on `HYBRID` + `GAP+20%`
 *   3. `CoinHash 50/50` split (`EVEN` vs `ODD` coin halves!) on `18M 1m`
 *   4. `DD-Brake` tuning check (`15/7.5` vs `10/5`) & `BOTH (S.30 | M.55)` vs `HYBRID (S.30 + M.55)`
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
const MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const P97 = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase97_1m_monitor_data.json';
const { trades: raw18 } = JSON.parse(await fs.readFile(P97, 'utf8'));
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function hashSym(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h & 1; }

function predV2(t, s) {
  const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8)));
  const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]];
  let z = MOD.b0;
  for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i];
  return sig(z);
}

async function load1h(kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const fC = new Map(), gC = new Map(), tC = new Map(), ld = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 180 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  const flAt = (ts) => { const t = tC.get(ts) || 0; return t ? (fC.get(ts) || 0) / t * 100 : 0; };
  const brAt = (ts) => { const t = tC.get(ts) || 0; return t ? (gC.get(ts) || 0) / t * 100 : 50; };
  const btcM = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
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
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
      if (ts - (last[code] || 0) < HOUR_MS) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03;
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex48G20 = null, ex72 = null, ex72G20 = null; const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav;
        const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) {
          const xp0 = isS ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998;
          const xp20 = isS ? Math.max(sl, o) * 1.205 : Math.min(sl, o) * 0.795;
          const r0 = (isS ? (ePx - xp0) / ePx : (xp0 - ePx) / ePx) * 100 + fAcc - 0.12;
          const r20 = (isS ? (ePx - xp20) / ePx : (xp20 - ePx) / ePx) * 100 + fAcc - 0.50;
          if (!ex48) { ex48 = [r0, bts, 'S']; ex48G20 = [r20, bts]; } ex72 = [r0, bts, 'S']; ex72G20 = [r20, bts]; break;
        }
        if (tp > 0 && h >= tp) { const r0 = 100 - cf * 100 - 0.09, r20 = 100 - cf * 100 - 0.45; if (!ex48) { ex48 = [r0, bts, 'T']; ex48G20 = [r20, bts]; } ex72 = [r0, bts, 'T']; ex72G20 = [r20, bts]; break; }
        if (f <= 46) { const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100; snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]); }
        if (f === 48) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex48 = [gR + fAcc - 0.12, bts, 'E']; ex48G20 = [gR + fAcc - 0.50, bts]; }
        if (f === 72) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex72 = [gR + fAcc - 0.12, bts, 'E']; ex72G20 = [gR + fAcc - 0.50, bts]; }
      }
      if (!ex48) continue;
      trs.push({ yr: new Date(ts).getUTCFullYear(), sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex48G20, ex72: ex72 || ex48, ex72G20: ex72G20 || ex48G20, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}

const [t21, tNw] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding'))
]);
const t18 = raw18.map((t) => ({ ...t, e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) } }));

function sim(arr, { softFrac = 0.30, monThr = 0.55, mode = 'hybrid', gap = 0, softSlip = 0, maxOpen = 10, pct = 0.10, brkHi = 15, brkLo = 7.5, half = null }) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), sls = 0, trs = 0;
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) {
      const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d);
      if (d >= brkHi) brk = true; else if (d <= brkLo) brk = false;
      cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1);
    }
  };
  for (const t of arr) {
    fl(t.ts);
    if (half !== null && hashSym(t.sym) !== half) continue;
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
    let mult = 1.0;
    if (t.code === 'FLIP_SHORT') mult = t.e.atrPct >= 3.0 ? 1.4 : (t.e.atrPct < 1.5 ? 0.65 : 1.0);
    else if (t.code === 'CAPITULATION_FLIP') mult = (t.e.fl >= 50 && t.e.chg <= -20) ? 1.45 : (t.e.br >= 55 ? 0.6 : 1.0);
    const rawM = eq * pct * mult * (brk ? 0.5 : 1);
    const used = open.reduce((s, o) => s + o.m, 0);
    const m = Math.min(eq - used, rawM);
    if (m < Math.max(10, rawM * 0.5)) continue;
    const slDist = Math.max(2, t.e.slDistPct);
    let r = gap > 0 ? t.ex48G20[0] : t.ex48[0], exTs = t.ex48[1], re = t.ex48[2];
    for (const s of t.snaps) {
      if (s[17] >= t.ex48[1]) break;
      if (s[0] < 60 || s[0] % 60 !== 0) continue;
      const sh = (mode === 'both' || t.code !== 'STRONG_SHORT') && (s[13] / slDist < softFrac);
      const mh = (mode === 'both' || t.code === 'STRONG_SHORT') && (predV2(t, s) >= monThr);
      if (sh || mh) { r = s[1] + s[14] - (gap > 0 ? 0.50 : 0.12) - softSlip; exTs = s[17]; re = sh ? 'SOFT' : 'MON'; break; }
    }
    if (re === 'E' && r <= 0 && t.code !== 'STRONG_SHORT') {
      r = gap > 0 ? (t.ex72G20 ? t.ex72G20[0] : t.ex72[0] - 0.38) : t.ex72[0]; exTs = t.ex72[1];
    }
    if (re === 'S') sls++; trs++;
    act.add(t.sym); open.push({ sym: t.sym, exTs, m, pnl: Math.max(-m, m * (r / 100)) });
  }
  fl(1e15);
  return { eq, dd, slPct: trs ? sls / trs * 100 : 0, trs };
}

console.log('=== 1. WIDE `softFrac` PLATEAU (monThr=0.55 fixed, `10s×10%`, `HYBRID`) ===');
for (const sf of [0.20, 0.25, 0.30, 0.35, 0.40]) {
  const m0 = sim(t18, { softFrac: sf, gap: 0 }), m20 = sim(t18, { softFrac: sf, gap: 20 });
  const a0 = sim(t21, { softFrac: sf, gap: 0 }), a20 = sim(t21, { softFrac: sf, gap: 20 });
  const n0 = sim(tNw, { softFrac: sf, gap: 0 }), n20 = sim(tNw, { softFrac: sf, gap: 20 });
  console.log(`  soft<${sf.toFixed(2)} | 18M $${m0.eq.toFixed(0).padStart(5)}/$${m20.eq.toFixed(0).padStart(4)}(${m0.dd.toFixed(0).padStart(2)}%,SL${m0.slPct.toFixed(0)}%) | 21-24 $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(3)} | New223 $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}`);
}

console.log('\n=== 2. WIDE `monThr` PLATEAU (softFrac=0.30 fixed, `10s×10%`, `HYBRID`) ===');
for (const mt of [0.45, 0.50, 0.55, 0.60, 0.65]) {
  const m0 = sim(t18, { monThr: mt, gap: 0 }), m20 = sim(t18, { monThr: mt, gap: 20 });
  const a0 = sim(t21, { monThr: mt, gap: 0 }), a20 = sim(t21, { monThr: mt, gap: 20 });
  const n0 = sim(tNw, { monThr: mt, gap: 0 }), n20 = sim(tNw, { monThr: mt, gap: 20 });
  console.log(`  mon>=${mt.toFixed(2)} | 18M $${m0.eq.toFixed(0).padStart(5)}/$${m20.eq.toFixed(0).padStart(4)}(${m0.dd.toFixed(0).padStart(2)}%) | 21-24 $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(3)} | New223 $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}`);
}

console.log('\n=== 3. `softSlip` TORTURE ON `HYBRID (0.30/0.55)` (`18M 1m`, `G20` hard SL!) ===');
for (const sl of [0, 2, 5, 10]) {
  const r10 = sim(t18, { gap: 20, softSlip: sl });
  const r20 = sim(t18, { gap: 20, softSlip: sl, maxOpen: 20, pct: 0.05 });
  console.log(`  softSlip=${String(sl).padStart(2)}% | 10s $${r10.eq.toFixed(0).padStart(4)}(DD ${r10.dd.toFixed(0)}%) | 20s $${r20.eq.toFixed(0).padStart(4)}(DD ${r20.dd.toFixed(0)}%)`);
}

console.log('\n=== 4. `CoinHash 50/50` ON `18M 1m` (`10s×10%`, ZERO OVERLAP COIN HALVES!) ===');
for (const h of [0, 1]) {
  const hy = sim(t18, { half: h, gap: 0 }), hy20 = sim(t18, { half: h, gap: 20 });
  const bo = sim(t18, { half: h, mode: 'both', gap: 0 }), bo20 = sim(t18, { half: h, mode: 'both', gap: 20 });
  console.log(`  Half ${h} | HYBRID G0 $${hy.eq.toFixed(0).padStart(5)} G20 $${hy20.eq.toFixed(0).padStart(4)} (DD ${hy.dd.toFixed(0)}%) | BOTH G0 $${bo.eq.toFixed(0).padStart(5)} G20 $${bo20.eq.toFixed(0).padStart(4)} (DD ${bo.dd.toFixed(0)}%)`);
}

console.log('\n=== 5. `DD-Brake` CHECK (`15/7.5` vs `10/5`) ON `HYBRID (0.30/0.55)` (`10s×10%`) ===');
for (const [hi, lo] of [[15, 7.5], [10, 5]]) {
  const m0 = sim(t18, { brkHi: hi, brkLo: lo, gap: 0 }), m20 = sim(t18, { brkHi: hi, brkLo: lo, gap: 20 });
  const a0 = sim(t21, { brkHi: hi, brkLo: lo, gap: 0 }), a20 = sim(t21, { brkHi: hi, brkLo: lo, gap: 20 });
  const n0 = sim(tNw, { brkHi: hi, brkLo: lo, gap: 0 }), n20 = sim(tNw, { brkHi: hi, brkLo: lo, gap: 20 });
  console.log(`  Brk ${hi}/${lo} | 18M $${m0.eq.toFixed(0).padStart(5)}/$${m20.eq.toFixed(0).padStart(4)}(${m0.dd.toFixed(0)}%) | 21-24 $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(3)}(${a0.dd.toFixed(0)}%) | New223 $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}`);
}
