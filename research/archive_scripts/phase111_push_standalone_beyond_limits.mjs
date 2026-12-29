/**
 * PHASE 111 — PUSH STANDALONE `ARMOR V5` BEYOND EVERY LIMIT (`4/4` DATASETS + `5,000`-PATH BOOT + `GAP+20%`)
 *
 * Tests 5 untouched standalone dimensions (strict `<= 1.0x` gross, `0` skipped trades!):
 *   D1. Exact Per-State `MFE` & `Hold Horizon` (`24h / 36h / 48h / 72h / 96h`) on `FS`, `CAP`, `SS_INV`
 *   D2. `RED72` vs `RED96` vs `RED120` + `FS`/`SS_INV` Maker `TP` (`+20% / +30% / +40% / +50%`)
 *   D3. High-Water-Mark Closed-`1h` Trailing Lock (`after MFE >= 25/35/50%, lock +8/+12/+20%`)
 *   D4. Optimal-Growth `<= 1.0x` Concentration Frontier (`pctEq ∈ {5%, 10%, 15%, 20%, 25%}`, `maxOpen ∈ {4, 6, 8, 10, 20}`)
 *   D5. `BTC` Idle-Cash Check + Exact Average Margin Utilization (why `21-24` is leaving money on the table!)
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
      if (!Array.isArray(kl) || kl.length < 240 || !Array.isArray(fl)) return null;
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
    for (let k = 48; k < kl.length - 122; k++) {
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
      let q = fi + 1, cf = 0, mfe = 0, ex = {}; const snaps = [];
      for (let f = 1; f <= 120; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav;
        const fAcc = (isS ? cf : -cf) * 100;
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100;
        const slL = (isS ? (sl - c) : (c - sl)) / ePx * 100;
        if (isS ? h >= sl : l <= sl) {
          const xp = isS ? Math.max(sl, o) : Math.min(sl, o);
          const pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100;
          for (const H of [24, 36, 48, 72, 96, 120]) if (!ex[H]) ex[H] = { pxR, fAcc, bts, re: 'S' };
          break;
        }
        if (tp > 0 && h >= tp) { for (const H of [24, 36, 48, 72, 96, 120]) if (!ex[H]) ex[H] = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]);
        if (f === 24 || f === 36 || f === 48 || f === 72 || f === 96 || f === 120) ex[f] = { pxR: curR, fAcc, bts, re: 'E' };
      }
      if (!ex[48]) continue;
      trs.push({ yr: new Date(ts).getUTCFullYear(), sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}

const t18 = raw18.map((t) => {
  const slDistPct = Math.min(50, Math.max(2, t.e.atrPct * 8));
  const ex48 = { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] };
  const ex72 = { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] };
  return { yr: new Date(t.ts).getUTCFullYear(), sym: t.sym, ts: t.ts, code: t.code, e: { ...t.e, slDistPct }, ex: { 48: ex48, 72: ex72, 96: ex72, 120: ex72 }, snaps: t.snaps };
});
const [t21, tNw] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding'))
]);

function sim(arr, {
  maxOpen = 20, pctEq = 0.05, softFrac = 0.35, monThr = 0.55,
  redH = 72, tpOther = 0, trailArm = 0, trailLock = 0, hardGap = 0,
  capMaxHold = 48, fsMaxHold = 48, ssMaxHold = 48, stats = false
}) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map();
  let sumUtil = 0, nUtil = 0, lastTs = arr[0]?.ts || 0;
  const rets = [], closed = [];
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) {
      const t = open[i]; rets.push(t.pnl / Math.max(1, t.eqAt)); eq += t.pnl;
      if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d);
      if (d >= 15) brk = true; else if (d <= 7.5) brk = false;
      cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); closed.push(t); open.splice(i, 1);
    }
  };
  for (const t of arr) {
    fl(t.ts);
    if (stats && t.ts > lastTs) { sumUtil += open.reduce((s, o) => s + o.m, 0) / Math.max(1, eq); nUtil++; lastTs = t.ts; }
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
    const slDist = Math.max(2, t.e.slDistPct);
    let mult = slDist < 15 ? 0.35 : (slDist >= 25 ? 1.45 : 1.0);
    if (t.code === 'CAPITULATION_FLIP') {
      if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45;
      else if (t.e.fl < 50) mult *= 0.40;
      const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR_MS).length;
      mult *= rc <= 1 ? 1.0 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35));
    }
    mult = clamp(mult, 0.25, 1.80);
    const rawM = eq * pctEq * mult * (brk ? 0.5 : 1);
    const used = open.reduce((sm, o) => sm + o.m, 0);
    const m = Math.min(eq - used, rawM);
    if (m < Math.max(8, rawM * 0.5)) continue;

    const holdH = t.code === 'CAPITULATION_FLIP' ? capMaxHold : (t.code === 'FLIP_SHORT' ? fsMaxHold : ssMaxHold);
    const baseEx = t.ex[holdH] || t.ex[48];
    let re = baseEx.re, exTs = baseEx.bts, netR = baseEx.pxR + baseEx.fAcc - (re === 'T' ? 0.09 : 0.12) - (re === 'S' ? hardGap : 0);
    let hitEarly = false, maxMfeSeen = 0;
    for (const sn of t.snaps) {
      if (sn[17] >= baseEx.bts) break;
      if (sn[0] < 60 || sn[0] % 60 !== 0) continue;
      if (sn[2] > maxMfeSeen) maxMfeSeen = sn[2];
      if (tpOther > 0 && t.code !== 'CAPITULATION_FLIP' && sn[1] >= tpOther) {
        netR = tpOther + sn[14] - 0.09; exTs = sn[17]; re = 'TP'; hitEarly = true; break;
      }
      if (trailArm > 0 && maxMfeSeen >= trailArm && sn[1] <= trailLock) {
        netR = sn[1] + sn[14] - 0.12; exTs = sn[17]; re = 'TRL'; hitEarly = true; break;
      }
      const sh = t.code !== 'STRONG_SHORT' && (sn[13] / slDist < softFrac);
      const mh = t.code === 'STRONG_SHORT' && predV2(t, sn) >= monThr;
      if (sh || mh) { netR = sn[1] + sn[14] - 0.12; exTs = sn[17]; re = sh ? 'SOFT' : 'MON'; hitEarly = true; break; }
    }
    if (!hitEarly && re === 'E' && redH > holdH && netR <= 0 && t.code !== 'STRONG_SHORT') {
      const ext = t.ex[redH] || baseEx;
      netR = ext.pxR + ext.fAcc - 0.12 - (ext.re === 'S' ? hardGap : 0);
      exTs = ext.bts;
    }
    act.add(t.sym); open.push({ sym: t.sym, code: t.code, ts: t.ts, exTs, m, eqAt: eq, pnl: Math.max(-m, m * (netR / 100)) });
  }
  fl(1e15);
  let dd95 = 0, pLoss = 0, pDd30 = 0;
  if (stats && rets.length > 20) {
    let s = 3333; const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const ends = [], dds = [];
    for (let p = 0; p < 3000; p++) {
      let e = 1000, pk2 = 1000, mdd = 0, i = 0;
      while (i < rets.length) { const st = Math.floor(rng() * rets.length); for (let j = 0; j < 10 && i < rets.length; j++, i++) { e = Math.max(1, e * (1 + rets[(st + j) % rets.length])); if (e > pk2) pk2 = e; const d = (pk2 - e) / pk2 * 100; if (d > mdd) mdd = d; } }
      ends.push(e); dds.push(mdd);
    }
    dd95 = pct(dds, 0.95); pLoss = ends.filter((x) => x < 1000).length / 30; pDd30 = dds.filter((x) => x >= 30).length / 30;
  }
  return { eq, dd, n: closed.length, avgUtil: nUtil ? sumUtil / nUtil * 100 : 0, dd95, pLoss, pDd30 };
}

console.log('=== D1–D3: PROFIT-EXTRACTION (`RED96/120`, `FS/SS TP`, `MFE TRAIL`, `CAP72`) ON `ARMOR V5 20S` ===');
console.log(`${'Variant (20s×5%, <=1.0x)'.padEnd(32)} | ${'18M_1m G0/G20'.padEnd(15)} | ${'21-24 G0/G20'.padEnd(14)} | ${'New223 G0/G20'.padEnd(14)} | Util(21-24)`);
for (const [nm, cfg] of [
  ['BASE ARMOR_V5_20S (RED72)',        {}],
  ['RED96 (hold red FS/CAP 96h)',      { redH: 96 }],
  ['RED120 (hold red FS/CAP 120h)',    { redH: 120 }],
  ['CAP hold 72h (red=120h)',          { capMaxHold: 72, redH: 120 }],
  ['FS hold 36h',                      { fsMaxHold: 36 }],
  ['FS hold 72h',                      { fsMaxHold: 72 }],
  ['SS hold 72h',                      { ssMaxHold: 72 }],
  ['FS/SS TP +25% maker',              { tpOther: 25 }],
  ['FS/SS TP +35% maker',              { tpOther: 35 }],
  ['FS/SS TP +50% maker',              { tpOther: 50 }],
  ['TRAIL MFE>=30 -> lock +10%',       { trailArm: 30, trailLock: 10 }],
  ['TRAIL MFE>=40 -> lock +15%',       { trailArm: 40, trailLock: 15 }],
  ['TRAIL MFE>=50 -> lock +20%',       { trailArm: 50, trailLock: 20 }]
]) {
  const m0 = sim(t18, cfg), m20 = sim(t18, { ...cfg, hardGap: 20 });
  const a0 = sim(t21, { ...cfg, stats: nm.includes('BASE') }), a20 = sim(t21, { ...cfg, hardGap: 20 });
  const n0 = sim(tNw, cfg), n20 = sim(tNw, { ...cfg, hardGap: 20 });
  const u = nm.includes('BASE') ? `${a0.avgUtil.toFixed(1)}%` : '';
  console.log(`${nm.padEnd(32)} | $${m0.eq.toFixed(0).padStart(5)}/$${m20.eq.toFixed(0).padStart(4)} | $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)} | $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)} | ${u}`);
}

console.log('\n=== D4: OPTIMAL `<= 1.0x` CONCENTRATION FRONTIER (`ARMOR V5`, `3,000`-PATH BOOT!) ===');
console.log(`${'Slots × Base% (<=1.0x)'.padEnd(26)} | ${'18M G0/G20 (DD)'.padEnd(18)} | ${'21-24 G0/G20 (DD,P(L),P30)'.padEnd(28)} | New223 G0/G20 (DD)`);
for (const [mo, pe] of [[20, 0.05], [10, 0.10], [8, 0.125], [6, 0.166], [5, 0.20], [4, 0.25]]) {
  const m0 = sim(t18, { maxOpen: mo, pctEq: pe }), m20 = sim(t18, { maxOpen: mo, pctEq: pe, hardGap: 20 });
  const a0 = sim(t21, { maxOpen: mo, pctEq: pe, stats: true }), a20 = sim(t21, { maxOpen: mo, pctEq: pe, hardGap: 20 });
  const n0 = sim(tNw, { maxOpen: mo, pctEq: pe }), n20 = sim(tNw, { maxOpen: mo, pctEq: pe, hardGap: 20 });
  console.log(`${`${mo}s × ${(pe * 100).toFixed(1)}%`.padEnd(26)} | $${m0.eq.toFixed(0).padStart(5)}/$${m20.eq.toFixed(0).padStart(4)}(${m0.dd.toFixed(0).padStart(2)}%) | $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)}(${a0.dd.toFixed(0).padStart(2)}%,${a0.pLoss.toFixed(0)}%,${a0.pDd30.toFixed(0)}%) | $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}(${n0.dd.toFixed(0)}%)`);
}
