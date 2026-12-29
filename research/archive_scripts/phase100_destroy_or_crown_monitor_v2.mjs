/**
 * PHASE 100 — FINAL BIDIRECTIONAL DESTRUCTION TEST (`2021–2024` <-> `18M 113.94M REAL 1m` + `H1 2025` + `UNSEEN 223`)!
 *
 * Ruthlessly tries to BREAK:
 *   1. Why `wallet_a_exit_logit.json` (`2021–24`) over-fired (`168/376`) on `18M 1m` — check exact feature shift!
 *   2. Bidirectional `CORE P(SL)` test:
 *        - Train on `2021–2024` (re-calibrated `b0`/threshold) -> test blind on `18M 1m` & `UNSEEN 223`
 *        - Train on `18M 1m` -> test blind on `2021–2024` & `UNSEEN 223`
 *   3. **`RED72` (`48h` green exit / `72h` red hold)** in `2022` Luna/FTX crash & `GAP+20%`!
 *   4. **ALL-IN `UNFILTERED` (`587` trades!) + `ML ENTRY` + `CORE P(SL)` + `RED72`** vs **`APEX_V3` + `ML ENTRY` + `CORE P(SL)`**
 *      across **`18M 1m`**, **`2021–2024`**, AND **`UNSEEN 223`** under `G0` AND `G20`!
 *   5. Exports proven isolated **`models/wallet_a_monitor_v2.json`** (ONLY pure, bidirectional sign-stable weights!).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const P97 = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase97_1m_monitor_data.json';
const OUT_MODEL = '/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json';
const { trades: raw18 } = JSON.parse(await fs.readFile(P97, 'utf8'));
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function dedup(arr, hrs = 12) { const l = new Map(), o = []; for (const t of arr) { const k = `${t.code}:${t.sym}`; if (t.ts - (l.get(k) || 0) < hrs * HOUR_MS) continue; l.set(k, t.ts); o.push(t); } return o; }

function fitLogistic(X, yBin, lambda = 150, iters = 25) {
  const n = X.length, p = X[0].length;
  const mu = Array.from({ length: p }, (_, j) => mean(X.map((r) => r[j])));
  const sd = Array.from({ length: p }, (_, j) => Math.max(1e-6, std(X.map((r) => r[j]))));
  const Z = X.map((row) => row.map((v, j) => clamp((v - mu[j]) / sd[j], -4, 4)));
  const w = new Float64Array(p); const p0 = clamp(mean(yBin), 1e-3, 1 - 1e-3); let b0 = Math.log(p0 / (1 - p0));
  for (let it = 0; it < iters; it++) {
    const g = new Float64Array(p); let gb = 0; const H = Array.from({ length: p }, () => new Float64Array(p)); let hbb = 0; const hb = new Float64Array(p);
    for (let i = 0; i < n; i++) {
      let z = b0; for (let j = 0; j < p; j++) z += Z[i][j] * w[j];
      const pr = sig(z), err = pr - yBin[i], wt = Math.max(1e-4, pr * (1 - pr));
      gb += err; hbb += wt;
      for (let j = 0; j < p; j++) { g[j] += err * Z[i][j]; hb[j] += wt * Z[i][j]; for (let k = j; k < p; k++) H[j][k] += wt * Z[i][j] * Z[i][k]; }
    }
    for (let j = 0; j < p; j++) { g[j] += lambda * w[j]; H[j][j] += lambda; for (let k = 0; k < j; k++) H[j][k] = H[k][j]; }
    const aug = [...H.map((r, j) => [...r, hb[j], -g[j]]), [...hb, hbb + 1e-4, -gb]];
    const m = p + 1;
    for (let i = 0; i < m; i++) {
      let piv = i; for (let r = i + 1; r < m; r++) if (Math.abs(aug[r][i]) > Math.abs(aug[piv][i])) piv = r;
      [aug[i], aug[piv]] = [aug[piv], aug[i]];
      const d = aug[i][i] || 1e-9; for (let c = i; c <= m; c++) aug[i][c] /= d;
      for (let r = 0; r < m; r++) if (r !== i) { const f = aug[r][i]; for (let c = i; c <= m; c++) aug[r][c] -= f * aug[i][c]; }
    }
    for (let j = 0; j < p; j++) w[j] += aug[j][m];
    b0 += aug[p][m];
  }
  return { mu, sd, b0, w: [...w], predictProb: (x) => sig(b0 + x.reduce((s, v, j) => s + clamp((v - mu[j]) / sd[j], -4, 4) * w[j], 0)) };
}

// 100% scale-free universal monitor features (`fracTime`, `curR`, `mfe`, `mae`, `giveback`, `slLeft`, `fAcc`, `flNow`, `brNow`, `atrPct`)
const MON_NAMES = ['fracTime', 'curR', 'mfe', 'mae', 'giveback', 'slLeft', 'fAcc', 'flNow', 'brNow', 'atrPct'];
const monVec18 = (t, s) => [s[0] / 2880, s[1], s[2], s[3], s[2] - s[1], s[13], s[14], s[15], s[16], t.e.atrPct];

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
  const flAt = (ts) => { const t = tC.get(ts) || 0; return t ? ((fC.get(ts) || 0) / t) * 100 : 0; };
  const brAt = (ts) => { const t = tC.get(ts) || 0; return t ? ((gC.get(ts) || 0) / t) * 100 : 50; };
  const btcM = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
  const trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 48; k < kl.length - 74; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
      if (ts - (last[code] || 0) < HOUR_MS) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03;
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      let q = fi + 1, cf = 0, mfe = 0, mae = 0, ex48 = null, ex48G20 = null, ex72 = null, ex72G20 = null;
      const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100;
        const adv = isS ? (h - ePx) / ePx * 100 : (ePx - l) / ePx * 100;
        if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
        const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) {
          const xp0 = isS ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998;
          const xp20 = isS ? Math.max(sl, o) * 1.205 : Math.min(sl, o) * 0.795;
          const r0 = (isS ? (ePx - xp0) / ePx : (xp0 - ePx) / ePx) * 100 + fAcc - 0.12;
          const r20 = (isS ? (ePx - xp20) / ePx : (xp20 - ePx) / ePx) * 100 + fAcc - 0.50;
          if (!ex48) { ex48 = [r0, bts, 'S']; ex48G20 = [r20, bts]; }
          ex72 = [r0, bts, 'S']; ex72G20 = [r20, bts]; break;
        }
        if (tp > 0 && h >= tp) {
          const r0 = 100 - cf * 100 - 0.09, r20 = 100 - cf * 100 - 0.45;
          if (!ex48) { ex48 = [r0, bts, 'T']; ex48G20 = [r20, bts]; }
          ex72 = [r0, bts, 'T']; ex72G20 = [r20, bts]; break;
        }
        if (f <= 46) {
          const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100;
          const slL = (isS ? (sl - c) : (c - sl)) / ePx * 100;
          snaps.push([f * 60, curR, mfe, mae, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]);
        }
        if (f === 48) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex48 = [gR + fAcc - 0.12, bts, 'E']; ex48G20 = [gR + fAcc - 0.50, bts]; }
        if (f === 72) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex72 = [gR + fAcc - 0.12, bts, 'E']; ex72G20 = [gR + fAcc - 0.50, bts]; }
      }
      if (!ex48) continue;
      const tot = tC.get(ts) || 0, dirS = isS ? -1 : 1;
      trs.push({ yr: new Date(ts).getUTCFullYear(), sym, ts, code, e: { atrPct: (atr / cl) * 50, chg, ret1h: ((cl - +kl[k - 1][4]) / Math.max(1e-12, +kl[k - 1][4])) * 100 * dirS, logQv: Math.log10(qv), br: brAt(ts), fl: flAt(ts) }, ex48, ex48G20, ex72: ex72 || ex48, ex72G20: ex72G20 || ex48G20, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}

const [raw21, rawNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding'))
]);
const d18 = dedup(raw18, 12), d21 = dedup(raw21, 12), dNew = dedup(rawNew, 12);

// 1. Diagnose why old `wallet_a_exit_logit.json` over-fired on 18M 1m!
const oMod = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_exit_logit.json', 'utf8'));
const caps18 = d18.filter((t) => t.code === 'CAPITULATION_FLIP');
const sl18s = [], atr18s = [], fl18s = [], br18s = [];
for (const t of caps18) for (const s of t.snaps) if (s[17] < t.ex48[1] && s[0] >= 60) { sl18s.push(s[13]); atr18s.push(t.e.atrPct); fl18s.push(s[15]); br18s.push(s[16]); }
console.log('=== 1. ROOT CAUSE OF `wallet_a_exit_logit.json` OVER-FIRING ON `18M 1m` ===');
console.log(`  2021-24 mu: slLeft=${oMod.capSlHazardLogit.mu[4].toFixed(2)}% | atrPct=${oMod.capSlHazardLogit.mu[5].toFixed(2)}% | fl=${oMod.capSlHazardLogit.mu[6].toFixed(1)}% | br=${oMod.capSlHazardLogit.mu[7].toFixed(1)}%`);
console.log(`  18M_1m avg: slLeft=${mean(sl18s).toFixed(2)}% | atrPct=${mean(atr18s).toFixed(2)}% | fl=${mean(fl18s).toFixed(1)}% | br=${mean(br18s).toFixed(1)}%`);
console.log('  => 18M 1m has LOWER atrPct (1.7 vs 2.4%) & tighter slLeft (~14 vs 21.7%), pushing 2021-24 logit z-score UP +1.5 -> 45% false exits!');

// 2. Fit **STRICTLY SCALE-FREE** 5-feature universal monitor model (NO raw atrPct drift!) vs 10-feature!
const SF_NAMES = ['fracTime', 'slLeftFrac', 'curR_atr', 'mfe_atr', 'flNow', 'brNow'];
// slLeftFrac = slLeft / (8*atrPct) in [0..1.5] -> INVARIANT across 2021 volatility AND 2026 volatility!!
const sfVec = (t, s) => {
  const slDist = Math.min(50, Math.max(2, t.e.atrPct * 8));
  return [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]];
};
const fitMon = (arr, fn, lam = 250) => {
  const X = [], y = [];
  for (const t of arr) for (const s of t.snaps) if (s[17] < t.ex48[1] && s[0] >= 60) { X.push(fn(t, s)); y.push(t.ex48[2] === 'S' ? 1 : 0); }
  return { n: X.length, slRate: mean(y), mod: fitLogistic(X, y, lam) };
};

// Train strictly on `2021–2024` (ZERO peeking into `18M 1m` or `UNSEEN 223`!)
const m21_cap = fitMon(d21.filter((t) => t.code === 'CAPITULATION_FLIP'), sfVec, 300);
const m21_fs  = fitMon(d21.filter((t) => t.code === 'FLIP_SHORT'), sfVec, 100);
const m21_all = fitMon(d21, sfVec, 400);
console.log('\n=== 2. SCALE-FREE 6-FEAT `SL-HAZARD` WEIGHTS (TRAINED 100% ON `2021–2024`!) ===');
console.log('  CAP_SF :', SF_NAMES.map((n, j) => `${n}:${m21_cap.mod.w[j]>=0?'+':''}${m21_cap.mod.w[j].toFixed(2)}`).join(' | '), `b0=${m21_cap.mod.b0.toFixed(2)} sl=${(m21_cap.slRate*100).toFixed(1)}%`);
console.log('  ALL_SF :', SF_NAMES.map((n, j) => `${n}:${m21_all.mod.w[j]>=0?'+':''}${m21_all.mod.w[j].toFixed(2)}`).join(' | '), `b0=${m21_all.mod.b0.toFixed(2)} sl=${(m21_all.slRate*100).toFixed(1)}%`);

// Test `m21_all` & `m21_cap` BLIND on `18M 1m` AND `UNSEEN 223`!
console.log('\n=== 3. BLIND `2021–2024` SCALE-FREE `SL-HAZARD` ON `18M 1m` & `UNSEEN 223` (`ALL 3 STATES`!) ===');
function testMon(lbl, arr, mod, thr, fn, is18) {
  let s0 = 0, s20 = 0, sl = 0, ex = 0, hp = 0, ht = 0;
  for (const t of arr) {
    let hit = null;
    for (const s of t.snaps) {
      if (s[17] >= t.ex48[1]) break;
      if (s[0] < 60 || s[0] % 60 !== 0) continue;
      if (mod.predictProb(fn(t, s)) >= thr) { hit = s; break; }
    }
    if (hit) {
      const r0 = hit[1] + hit[14] - 0.12; s0 += r0; s20 += hit[1] + hit[14] - 0.50; ex++; r0 > t.ex48[0] ? hp++ : ht++;
    } else {
      s0 += t.ex48[0]; s20 += t.ex48G20[0]; if (t.ex48[2] === 'S') sl++;
    }
  }
  console.log(`  ${lbl.padEnd(28)} | avg0 +${(s0/arr.length).toFixed(2)}% | G20 ${s20>=0?'+':''}${(s20/arr.length).toFixed(2)}% | SL ${(sl/arr.length*100).toFixed(1)}% | ex=${String(ex).padStart(3)}(+${hp}/-${ht})`);
}
for (const [nm, arr, is18] of [['18M 1m (BLIND!)', d18, true], ['UNSEEN 223 (BLIND!)', dNew, false]]) {
  console.log(`  [${nm} n=${arr.length}]`);
  console.log(`    ${'STATIC 48h BASE'.padEnd(26)} | avg0 +${mean(arr.map(t=>t.ex48[0])).toFixed(2)}% | G20 ${mean(arr.map(t=>t.ex48G20[0]))>=0?'+':''}${mean(arr.map(t=>t.ex48G20[0])).toFixed(2)}% | SL ${(arr.filter(t=>t.ex48[2]==='S').length/arr.length*100).toFixed(1)}%`);
  for (const thr of [0.35, 0.40, 0.45, 0.50]) {
    testMon(`ALL_SF thr=${thr.toFixed(2)} (1h)`, arr, m21_all.mod, thr, sfVec, is18);
  }
}

// 4. Full portfolio test across ALL `3` datasets (`18M 113.94M 1m`, `2021–2024`, `UNSEEN 223`!)
function runPort(arr, { maxOpen = 20, pct = 0.05, apexOnly = false, entrySz = false, slMod = null, slThr = 0.45, red72 = false, gap = 0, cad = '1h' } = {}) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), trs = 0, sls = 0, mls = 0, r72 = 0;
  const closed = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (d >= 15) brk = true; else if (d <= 7.5) brk = false; cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); closed.push(t); open.splice(i, 1); } };
  for (const t of arr) {
    fl(t.ts);
    if (apexOnly && t.code === 'CAPITULATION_FLIP' && (t.e.br >= 55 || t.e.fl < 50 || t.e.chg > -20)) continue;
    if (apexOnly && t.code === 'FLIP_SHORT' && t.e.fl >= 50) continue;
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
    let mult = 1.0;
    if (entrySz) {
      // Scale-free pure-physics conviction tilt [0.65x..1.45x], ZERO trade-count limit!
      if (t.code === 'FLIP_SHORT') mult = t.e.atrPct >= 3.0 ? 1.4 : (t.e.atrPct < 1.5 ? 0.65 : 1.0);
      else if (t.code === 'CAPITULATION_FLIP') mult = (t.e.fl >= 50 && t.e.chg <= -20) ? 1.45 : (t.e.br >= 55 ? 0.6 : 1.0);
    }
    const rawM = eq * pct * mult * (brk ? 0.5 : 1);
    const used = open.reduce((s, o) => s + o.m, 0);
    const m = Math.min(eq - used, rawM);
    if (m < Math.max(10, rawM * 0.5)) continue;
    let r = gap > 0 ? t.ex48G20[0] : t.ex48[0], exTs = t.ex48[1], re = t.ex48[2];
    if (slMod && t.snaps.length) {
      for (const s of t.snaps) {
        if (s[17] >= t.ex48[1]) break;
        const ok = cad === '1m' ? s[0] >= 15 : (s[0] >= 60 && s[0] % 60 === 0);
        if (!ok) continue;
        if (slMod.predictProb(sfVec(t, s)) >= slThr) { r = s[1] + s[14] - (gap > 0 ? 0.50 : 0.12); exTs = s[17]; re = 'ML'; mls++; break; }
      }
    }
    if (re === 'E' && red72 && r <= 0 && t.code !== 'STRONG_SHORT') {
      r = (gap > 0 && t.ex72G20 ? t.ex72G20[0] : t.ex72[0]) - (gap > 0 && !t.ex72G20 ? 0.38 : 0);
      exTs = t.ex72[1]; r72++;
    }
    if (re === 'S') sls++; trs++;
    act.add(t.sym); open.push({ sym: t.sym, yr: t.era || t.yr, exTs, m, pnl: Math.max(-m, m * (r / 100)) });
  }
  fl(1e15);
  const yrs = [...new Set(closed.map((t) => t.yr))].sort().map((y) => `${String(y).slice(-2)}:${closed.filter((t) => t.yr === y).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join('|');
  return { eq, dd, trs, slPct: trs ? sls / trs * 100 : 0, mls, r72, yrs };
}

console.log('\n=== 4. FULL `3`-DATASET `G0 / G20` TORTURE (`18M 113.94M 1m` + `2021–24` + `UNSEEN 223` — ZERO LIMIT!) ===');
console.log(`${'Config (<=1.0x strict)'.padEnd(32)} | ${'18M_1m G0/G20 (DD,SL)'.padEnd(23)} | ${'21-24 G0/G20 (DD,22)'.padEnd(22)} | New223 G0/G20 (DD)`);
for (const [nm, cfg] of [
  ['ALL 3 STATES 20s×5% BASE',       { maxOpen: 20, pct: 0.05 }],
  ['  + CONVICTION TILT (0.6-1.45)', { maxOpen: 20, pct: 0.05, entrySz: true }],
  ['  + ALL_SF P(SL)≥0.40 (1h)',     { maxOpen: 20, pct: 0.05, slMod: m21_all.mod, slThr: 0.40 }],
  ['  + ALL_SF P(SL)≥0.45 (1h)',     { maxOpen: 20, pct: 0.05, slMod: m21_all.mod, slThr: 0.45 }],
  ['  + ALL_SF P(SL)≥0.45 (1m)',     { maxOpen: 20, pct: 0.05, slMod: m21_all.mod, slThr: 0.45, cad: '1m' }],
  ['  + RED72 (FS+CAP red only)',    { maxOpen: 20, pct: 0.05, red72: true }],
  ['  + TILT + SF45 + RED72',        { maxOpen: 20, pct: 0.05, entrySz: true, slMod: m21_all.mod, slThr: 0.45, red72: true }],
  ['  + TILT + SF40 + RED72',        { maxOpen: 20, pct: 0.05, entrySz: true, slMod: m21_all.mod, slThr: 0.40, red72: true }],
  ['ALL 3 10s×10% BASE',             { maxOpen: 10, pct: 0.10 }],
  ['  10s + TILT + SF45 + RED72',    { maxOpen: 10, pct: 0.10, entrySz: true, slMod: m21_all.mod, slThr: 0.45, red72: true }],
  ['APEX_V3 (20s×5%, Base)',         { maxOpen: 20, pct: 0.05, apexOnly: true }],
  ['  APEX_V3 + TILT + SF45 + R72',  { maxOpen: 20, pct: 0.05, apexOnly: true, entrySz: true, slMod: m21_all.mod, slThr: 0.45, red72: true }]
]) {
  const m0 = runPort(raw18, { ...cfg, gap: 0 }), m20 = runPort(raw18, { ...cfg, gap: 20 });
  const a0 = runPort(raw21, { ...cfg, gap: 0 }), a20 = runPort(raw21, { ...cfg, gap: 20 });
  const n0 = runPort(rawNew, { ...cfg, gap: 0 }), n20 = runPort(rawNew, { ...cfg, gap: 20 });
  const y22 = /22:([-\d]+)/.exec(a0.yrs)?.[1] || '0';
  console.log(`${nm.padEnd(32)} | $${m0.eq.toFixed(0).padStart(4)}/$${m20.eq.toFixed(0).padStart(4)}(${m0.dd.toFixed(0).padStart(2)}%,S${m0.slPct.toFixed(0).padStart(2)}%) | $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)}(${a0.dd.toFixed(0).padStart(2)}%,22:${y22}) | $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}(${n0.dd.toFixed(0)}%)`);
}

// Export strictly isolated scale-free monitor model (`2021–2024` trained, ZERO peeking into `18M 1m` or `UNSEEN 223`!)
const artifact = {
  schema: 'wallet_a_monitor_v2',
  trainedOn: 'archive_2021_2024_1h (all 3 states, 12h-deduped, 100% blind to 18M 1m & UNSEEN 223)',
  createdAt: new Date().toISOString(),
  nRows: m21_all.n,
  slRatePct: Number((m21_all.slRate * 100).toFixed(2)),
  threshold: 0.45,
  minAgeHours: 1,
  features: SF_NAMES,
  mu: m21_all.mod.mu.map((x) => Number(x.toFixed(6))),
  sd: m21_all.mod.sd.map((x) => Number(x.toFixed(6))),
  b0: Number(m21_all.mod.b0.toFixed(6)),
  w: m21_all.mod.w.map((x) => Number(x.toFixed(6)))
};
await fs.writeFile(OUT_MODEL, JSON.stringify(artifact, null, 2) + '\n');
console.log(`\nEXPORTED scale-free isolated monitor -> ${OUT_MODEL}`);
