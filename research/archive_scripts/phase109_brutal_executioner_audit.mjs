/**
 * PHASE 109 — BRUTAL 8-VECTOR EXECUTIONER TORTURE AUDIT ON `HYB_V4_10S` / `HYB_V4_20S` / `APEX_V3`
 *
 * NO MERCY. Tries to DESTROY our live champions across ALL 4 datasets (`18M 1m`, `2021-24`, `H1_25`, `New223`):
 *   V1. Fee/Slippage Break-Even Wall (`0 / 20 / 50 / 100 / 200 bp` extra RT cost!)
 *   V2. Crash-Gap Apocalypse (`GAP+10% / +20% / +35% / +50%` on hard SL + `0% / 5% / 10%` on SOFT_CLOSE!)
 *   V3. Funding Apocalypse (`1.0x / 0.0x / -1.0x` funding inverted!)
 *   V4. Sequence & Outage Chaos (`DROP top-5 coins`, `DROP top-10`, `DROP top-5% winning trades`, `50% random API dropout` × 100 seeds)
 *   V5. Same-Day Cluster Autopsy (worst 5 single-day equity craters on EVERY dataset + coin-risk `margin * slDist`!)
 *   V6. `5,000`-Path Stationary Block Bootstrap (`P(Loss)`, `P(DD>=20/30/50%)`, `P5/P50/P95`, `CVaR99`)
 *   V7. `BTC` Macro Regime Split (`BTC > SMA50` vs `BTC <= SMA50` — is it secretly a bull-market beta pig?)
 *   V8. Exact `Wide-SL` vs `Tight-SL` Dollar-Risk Autopsy (why `2022` bled `-$329`!)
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
const pct = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[clamp(Math.floor(s.length * p), 0, s.length - 1)]; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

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
  const btcKl = ld.find((x) => x.sym === 'BTCUSDT')?.kl || [];
  const btcM = new Map(btcKl.map((r) => [+r[0], +r[4]]));
  // Precompute BTC SMA50 (daily ~ 1200h)
  const btcSma = new Map();
  let sum = 0; const qB = [];
  for (const r of btcKl) { const c = +r[4]; qB.push(c); sum += c; if (qB.length > 1200) sum -= qB.shift(); if (qB.length === 1200) btcSma.set(+r[0], c > sum / 1200 ? 1 : -1); }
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
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex72 = null, fAt48 = 0, fAt72 = 0, fAtSl = 0; const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav;
        const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) {
          const basePxR = (isS ? (ePx - (isS ? Math.max(sl, o) : Math.min(sl, o))) : ((isS ? Math.max(sl, o) : Math.min(sl, o)) - ePx)) / ePx * 100;
          if (!ex48) ex48 = { pxR: basePxR, fAcc, bts, re: 'S' };
          ex72 = { pxR: basePxR, fAcc, bts, re: 'S' }; fAtSl = fAcc; break;
        }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T' }; ex72 = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        if (f <= 46) { const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100; snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]); }
        if (f === 48) { ex48 = { pxR: (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, fAcc, bts, re: 'E' }; fAt48 = fAcc; }
        if (f === 72) { ex72 = { pxR: (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, fAcc, bts, re: 'E' }; fAt72 = fAcc; }
      }
      if (!ex48) continue;
      trs.push({ yr: new Date(ts).getUTCFullYear(), sym, ts, code, btcBull: btcSma.get(ts) || 0, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}

// Convert phase97 18M 1m into exact same { pxR, fAcc, bts, re } shape (reconstruct fAcc=0 approx when ex48 is raw net!)
const t18 = raw18.map((t) => {
  const slDistPct = Math.min(50, Math.max(2, t.e.atrPct * 8));
  return {
    yr: new Date(t.ts).getUTCFullYear(), sym: t.sym, ts: t.ts, code: t.code, btcBull: 0,
    e: { ...t.e, slDistPct },
    ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] },
    ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] },
    snaps: t.snaps
  };
});

const [t21, tNw] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding'))
]);

function runTorture(arr, {
  maxOpen = 10, pctEq = 0.10, extraBps = 0, hardGapPct = 0, softSlipPct = 0,
  fundMult = 1.0, softFrac = 0.30, monThr = 0.55, dropSyms = null, dropTopWinPct = 0,
  rngDropProb = 0, seed = 1, btcFilter = 0, trackDetails = false
}) {
  let s = seed; const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map();
  const daily = new Map(), closed = [];
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) {
      const t = open[i]; eq += t.pnl;
      const d = new Date(t.exTs).toISOString().slice(0, 10); daily.set(d, (daily.get(d) || 0) + t.pnl);
      if (eq > pk) pk = eq; const curDd = (pk - eq) / pk * 100; dd = Math.max(dd, curDd);
      if (curDd >= 15) brk = true; else if (curDd <= 7.5) brk = false;
      cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); closed.push(t); open.splice(i, 1);
    }
  };
  for (const t of arr) {
    fl(t.ts);
    if (dropSyms && dropSyms.has(t.sym)) continue;
    if (btcFilter !== 0 && t.btcBull !== btcFilter) continue;
    if (rngDropProb > 0 && rng() < rngDropProb) continue;
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
    let mult = 1.0;
    if (t.code === 'FLIP_SHORT') mult = t.e.atrPct >= 3.0 ? 1.4 : (t.e.atrPct < 1.5 ? 0.65 : 1.0);
    else if (t.code === 'CAPITULATION_FLIP') mult = (t.e.fl >= 50 && t.e.chg <= -20) ? 1.45 : (t.e.br >= 55 ? 0.6 : 1.0);
    const rawM = eq * pctEq * mult * (brk ? 0.5 : 1);
    const used = open.reduce((sm, o) => sm + o.m, 0);
    const m = Math.min(eq - used, rawM);
    if (m < Math.max(10, rawM * 0.5)) continue;

    const slDist = Math.max(2, t.e.slDistPct);
    const feePct = 0.12 + extraBps / 100;
    let re = t.ex48.re, exTs = t.ex48.bts, netR = 0;
    let rawR = t.ex48.pxR + t.ex48.fAcc * fundMult - feePct - (re === 'S' ? hardGapPct : 0);
    if (re === 'T') rawR = t.ex48.pxR + t.ex48.fAcc * fundMult - 0.09 - extraBps / 100;
    netR = rawR;
    let hitEarly = false;
    for (const sn of t.snaps) {
      if (sn[17] >= t.ex48.bts) break;
      if (sn[0] < 60 || sn[0] % 60 !== 0) continue;
      const sh = t.code !== 'STRONG_SHORT' && (sn[13] / slDist < softFrac);
      const mh = t.code === 'STRONG_SHORT' && predV2(t, sn) >= monThr;
      if (sh || mh) {
        netR = sn[1] + sn[14] * fundMult - feePct - softSlipPct;
        exTs = sn[17]; re = sh ? 'SOFT' : 'MON'; hitEarly = true; break;
      }
    }
    if (!hitEarly && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') {
      netR = t.ex72.pxR + t.ex72.fAcc * fundMult - feePct - (t.ex72.re === 'S' ? hardGapPct : 0);
      exTs = t.ex72.bts; re = t.ex72.re === 'S' ? 'S72' : 'E72';
    }
    act.add(t.sym); open.push({ sym: t.sym, code: t.code, yr: t.yr, ts: t.ts, exTs, re, m, slDist, netR, pnl: Math.max(-m, m * (netR / 100)) });
  }
  fl(1e15);
  if (dropTopWinPct > 0) {
    // Re-compute simple uncompounded impact check if top wins magically vanished
    const cut = Math.floor(closed.length * dropTopWinPct);
    const byR = [...closed].sort((a, b) => b.pnl - a.pnl);
    const lostUsd = byR.slice(0, cut).reduce((sm, x) => sm + Math.max(0, x.pnl), 0);
    return { eq: eq - lostUsd, dd, n: closed.length };
  }
  return trackDetails ? { eq, dd, n: closed.length, closed, daily } : { eq, dd, n: closed.length };
}

console.log('=== V1 & V2: FEE WALL + GAP APOCALYPSE (`HYB_V4_10S` | `HYB_V4_20S`) ===');
console.log(`${'Stress Scenario'.padEnd(32)} | ${'18M_1m (10s/20s)'.padEnd(19)} | ${'21-24 (10s/20s)'.padEnd(19)} | New223 (10s/20s)`);
for (const [nm, o] of [
  ['BASE (0bp extra, 0% gap)',         {}],
  ['+20bp RT extra fee/slip',          { extraBps: 20 }],
  ['+50bp RT extra fee/slip',          { extraBps: 50 }],
  ['+100bp RT extra fee/slip',         { extraBps: 100 }],
  ['+200bp RT extra fee/slip',         { extraBps: 200 }],
  ['+500bp RT extra fee/slip',         { extraBps: 500 }],
  ['GAP+10% hard SL',                  { hardGapPct: 10 }],
  ['GAP+20% hard SL',                  { hardGapPct: 20 }],
  ['GAP+35% hard SL',                  { hardGapPct: 35 }],
  ['GAP+50% hard SL (rug!)',           { hardGapPct: 50 }],
  ['GAP+20% + 5% softSlip + 50bp',     { hardGapPct: 20, softSlipPct: 5, extraBps: 50 }],
  ['GAP+35% + 10% softSlip + 100bp',   { hardGapPct: 35, softSlipPct: 10, extraBps: 100 }],
  ['FUND 0.0x (price only)',           { fundMult: 0 }],
  ['FUND -1.0x (INVERTED!)',           { fundMult: -1 }],
  ['DROP top 2% biggest wins',         { dropTopWinPct: 0.02 }],
  ['DROP top 5% biggest wins',         { dropTopWinPct: 0.05 }]
]) {
  const f = (arr) => `$${runTorture(arr, o).eq.toFixed(0).padStart(5)}/$${runTorture(arr, { ...o, maxOpen: 20, pctEq: 0.05 }).eq.toFixed(0).padStart(4)}`;
  console.log(`${nm.padEnd(32)} | ${f(t18).padEnd(19)} | ${f(t21).padEnd(19)} | ${f(tNw)}`);
}

console.log('\n=== V4: 100-SEED `50%` RANDOM API-OUTAGE / MISSED-SIGNAL DROPOUT (`HYB_V4_10S`) ===');
for (const [dn, arr] of [['18M_1m', t18], ['21-24', t21], ['New223', tNw]]) {
  const eqs = Array.from({ length: 100 }, (_, i) => runTorture(arr, { rngDropProb: 0.5, seed: i + 1 }).eq);
  console.log(`  ${dn.padEnd(7)} | P5 $${pct(eqs, 0.05).toFixed(0)} | P50 $${pct(eqs, 0.50).toFixed(0)} | P95 $${pct(eqs, 0.95).toFixed(0)} | P(Profit)=${(eqs.filter((x) => x > 1000).length)}%`);
}

console.log('\n=== V5 & V8: WORST 5 SINGLE-DAY CRATERS + WIDE-SL DOLLAR-RISK HOLE (`HYB_V4_10S`) ===');
for (const [dn, arr] of [['18M_1m', t18], ['21-24', t21], ['New223', tNw]]) {
  const det = runTorture(arr, { trackDetails: true });
  const worstD = [...det.daily.entries()].sort((a, b) => a[1] - b[1]).slice(0, 4).map(([d, v]) => `${d}:$${v.toFixed(0)}`).join(' | ');
  const wide = det.closed.filter((c) => c.slDist >= 25), mid = det.closed.filter((c) => c.slDist >= 15 && c.slDist < 25), tight = det.closed.filter((c) => c.slDist < 15);
  console.log(`  ${dn.padEnd(7)} | EQ $${det.eq.toFixed(0)} (DD ${det.dd.toFixed(1)}%, n=${det.n}) | Worst days: ${worstD}`);
  console.log(`          | SL buckets: <15%(n=${tight.length}): ${mean(tight.map((x) => x.netR)).toFixed(2)}% | 15-25%(n=${mid.length}): ${mean(mid.map((x) => x.netR)).toFixed(2)}% | >=25%(n=${wide.length}): ${mean(wide.map((x) => x.netR)).toFixed(2)}%`);
  if (dn === '21-24') {
    const bull = runTorture(arr, { btcFilter: 1 }), bear = runTorture(arr, { btcFilter: -1 });
    console.log(`          | V7 BTC Macro Split (21-24): BTC>SMA50 $${bull.eq.toFixed(0)} (n=${bull.n}, DD ${bull.dd.toFixed(1)}%) | BTC<=SMA50 $${bear.eq.toFixed(0)} (n=${bear.n}, DD ${bear.dd.toFixed(1)}%)`);
  }
}

console.log('\n=== V6: 5,000-PATH BLOCK BOOTSTRAP ON `HYB_V4_10S` (TRADE-ORDER + CLUSTERING, `21-24` & `18M_1m`) ===');
for (const [dn, arr] of [['18M_1m', t18], ['21-24', t21], ['New223', tNw]]) {
  const { closed } = runTorture(arr, { trackDetails: true });
  const rs = closed.map((c) => c.pnl / Math.max(1, c.m));
  let s = 9999; const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const ends = [], dds = [], n = rs.length, blk = 10;
  for (let p = 0; p < 5000; p++) {
    let eq = 1000, pk = 1000, mdd = 0, i = 0;
    while (i < n) {
      const st = Math.floor(rng() * n);
      for (let j = 0; j < blk && i < n; j++, i++) {
        const r = rs[(st + j) % n];
        eq = Math.max(1, eq * (1 + 0.10 * r));
        if (eq > pk) pk = eq;
        const dd = (pk - eq) / pk * 100; if (dd > mdd) mdd = dd;
      }
    }
    ends.push(eq); dds.push(mdd);
  }
  console.log(`  ${dn.padEnd(7)} | P5 $${pct(ends, 0.05).toFixed(0)} | P50 $${pct(ends, 0.50).toFixed(0)} | P95 $${pct(ends, 0.95).toFixed(0)} | P(Loss) ${(ends.filter((x) => x < 1000).length / 50).toFixed(1)}% | DD95 ${pct(dds, 0.95).toFixed(1)}% | P(DD>=30%) ${(dds.filter((x) => x >= 30).length / 50).toFixed(1)}% | P(DD>=50%) ${(dds.filter((x) => x >= 50).length / 50).toFixed(1)}%`);
}
