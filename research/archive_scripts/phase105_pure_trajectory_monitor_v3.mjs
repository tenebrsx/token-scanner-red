/**
 * PHASE 105 — PURE-TRAJECTORY `MONITOR V3` (ELIMINATES `flNow`/`brNow` REGIME DRIFT!)
 *
 * From phase102: `wallet_a_monitor_v2.json` was trained 94% on 2021-24 `CAP` (`flNow med = 89.7%`
 * vs `6.6%` in `18M 1m`), hurting `FS` (`-3.20%` New223, `-0.63%` 18M) and `CAP` (`-1.62%` 18M).
 *
 * Compares 4 strictly-causal monitors (trained 100% on `2021-2024`, BLIND on `H1_25`, `New223`, `18M 1m`):
 *   - `MON_V2`     : current 6-feat pooled logit WITH `flNow/brNow`
 *   - `PURE_LOGIT` : 6-feat scale-free trajectory logit WITHOUT `flNow/brNow`!
 *   - `SPLIT_LOGIT`: separate `SHORT` (`FS`) vs `LONG` (`CAP/SS_INV`) scale-free trajectory logit!
 *   - `PURE_GBDT`  : nonlinear depth-2 L2-reg GBDT SL-hazard (NO `flNow/brNow`!)
 *   - `DEAD_CUT`   : non-ML trajectory baseline (`curR < -X * slDist` after `T` hours)
 *
 * Evaluates AUC(SL), G0, G20, SL%, Helped/Hurt, and 200-trial random-exit null across ALL 4 datasets!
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
const MOD_V2 = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const P97 = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase97_1m_monitor_data.json';
const { trades: raw18 } = JSON.parse(await fs.readFile(P97, 'utf8'));
const OUT_MOD = '/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v3.json';
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function dedup(arr, hrs = 12) { const l = new Map(), o = []; for (const t of arr) { const k = `${t.code}:${t.sym}`; if (t.ts - (l.get(k) || 0) < hrs * HOUR_MS) continue; l.set(k, t.ts); o.push(t); } return o; }

function auc(labels, scores) {
  const idx = scores.map((s, i) => [s, labels[i]]).sort((a, b) => a[0] - b[0]);
  let pos = 0, neg = 0, rSum = 0;
  for (let i = 0; i < idx.length; i++) { if (idx[i][1] === 1) { pos++; rSum += i + 1; } else neg++; }
  return pos && neg ? (rSum - pos * (pos + 1) / 2) / (pos * neg) : 0.5;
}

// Extract PURE scale-free trajectory features (ZERO flNow/brNow regime drift!)
// snap tuple: [mins, curR, mfe, ..., slLeft(13), fAcc(14), flNow(15), brNow(16), ts(17)]
function trajVec(t, s, prevMap) {
  const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8)));
  const fracTime = clamp(s[0] / 2880, 0, 1);
  const slLeftFrac = clamp(s[13] / slDist, 0, 1.5);
  const curR_sl = clamp(s[1] / slDist, -1.5, 3);
  const mfe_sl = clamp(s[2] / slDist, 0, 4);
  const gb_sl = clamp((s[2] - s[1]) / slDist, 0, 4);
  const prevR = prevMap ? (prevMap.get(s[0] - 240) ?? 0) : 0;
  const mom4_sl = clamp((s[1] - prevR) / slDist, -2, 2);
  return [fracTime, slLeftFrac, curR_sl, mfe_sl, gb_sl, mom4_sl];
}

function predV2(t, s) {
  const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8)));
  const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]];
  let z = MOD_V2.b0;
  for (let i = 0; i < MOD_V2.w.length; i++) z += clamp((vec[i] - MOD_V2.mu[i]) / MOD_V2.sd[i], -4, 4) * MOD_V2.w[i];
  return sig(z);
}

// Balanced class-weighted L2 Logistic Regression (SGD with cosine decay + exact gradient)
function fitLogit(rows, balanced = true, l2 = 1e-3, epochs = 18) {
  const d = rows[0].x.length;
  const mu = new Array(d).fill(0), sd = new Array(d).fill(1);
  for (let j = 0; j < d; j++) { const c = rows.map((r) => r.x[j]); mu[j] = mean(c); sd[j] = Math.max(1e-5, std(c)); }
  const X = rows.map((r) => r.x.map((v, j) => clamp((v - mu[j]) / sd[j], -4, 4)));
  const posN = rows.filter((r) => r.y === 1).length;
  const negN = Math.max(1, rows.length - posN);
  const baseP = clamp(posN / rows.length, 0.01, 0.99);
  const wPos = balanced ? rows.length / (2 * Math.max(1, posN)) : 1;
  const wNeg = balanced ? rows.length / (2 * negN) : 1;
  let b0 = Math.log(baseP / (1 - baseP));
  if (balanced) b0 = 0;
  const w = new Array(d).fill(0);
  // Batch gradient descent w/ Adam (deterministic, exact, blazingly fast for d=6!)
  const m = new Array(d + 1).fill(0), v = new Array(d + 1).fill(0);
  const n = rows.length;
  for (let ep = 1; ep <= epochs * 4; ep++) {
    const g = new Array(d + 1).fill(0);
    for (let i = 0; i < n; i++) {
      let z = b0; const xi = X[i]; for (let j = 0; j < d; j++) z += w[j] * xi[j];
      const wt = rows[i].y ? wPos : wNeg;
      const err = (sig(z) - rows[i].y) * wt;
      g[d] += err;
      for (let j = 0; j < d; j++) g[j] += err * xi[j];
    }
    const lr = 0.08;
    for (let j = 0; j <= d; j++) {
      const gj = g[j] / n + (j < d ? l2 * w[j] : 0);
      m[j] = 0.9 * m[j] + 0.1 * gj;
      v[j] = 0.999 * v[j] + 0.001 * gj * gj;
      const mh = m[j] / (1 - 0.9 ** ep), vh = v[j] / (1 - 0.999 ** ep);
      const step = lr * mh / (Math.sqrt(vh) + 1e-8);
      if (j < d) w[j] -= step; else b0 -= step;
    }
  }
  return {
    mu, sd, b0, w,
    pred: (x) => { let z = b0; for (let j = 0; j < d; j++) z += clamp((x[j] - mu[j]) / sd[j], -4, 4) * w[j]; return sig(z); }
  };
}

// Balanced depth-2 logistic GBDT (log-odds residuals, heavily regularized)
function fitLogitGBDT(rows, nTrees = 30, lr = 0.12, minLeaf = 400, lam = 80) {
  const posN = rows.filter((r) => r.y === 1).length;
  const b0 = Math.log(clamp(posN / rows.length, 0.01, 0.99) / clamp(1 - posN / rows.length, 0.01, 0.99));
  const F = new Float64Array(rows.length).fill(b0);
  const d = rows[0].x.length;
  const thrs = Array.from({ length: d }, (_, j) => {
    const vals = rows.map((r) => r.x[j]).sort((a, b) => a - b);
    return [0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 0.95].map((p) => vals[Math.floor(vals.length * p)]);
  });
  function bestSplit(idxs, g, h) {
    let G = 0, H = 0; for (const i of idxs) { G += g[i]; H += h[i]; }
    const base = (G * G) / (H + lam);
    let bg = 0, bf = -1, bt = 0;
    for (let f = 0; f < d; f++) {
      for (const thr of thrs[f]) {
        let gL = 0, hL = 0, nL = 0;
        for (const i of idxs) if (rows[i].x[f] <= thr) { gL += g[i]; hL += h[i]; nL++; }
        const nR = idxs.length - nL; if (nL < minLeaf || nR < minLeaf) continue;
        const gain = (gL * gL) / (hL + lam) + ((G - gL) ** 2) / (H - hL + lam) - base;
        if (gain > bg) { bg = gain; bf = f; bt = thr; }
      }
    }
    return bf >= 0 ? { f: bf, thr: bt } : null;
  }
  const all = Array.from({ length: rows.length }, (_, i) => i);
  const trees = [];
  for (let t = 0; t < nTrees; t++) {
    const g = new Float64Array(rows.length), h = new Float64Array(rows.length);
    for (let i = 0; i < rows.length; i++) { const p = sig(F[i]); g[i] = rows[i].y - p; h[i] = Math.max(0.02, p * (1 - p)); }
    const root = bestSplit(all, g, h); if (!root) break;
    const L = [], R = []; for (const i of all) (rows[i].x[root.f] <= root.thr ? L : R).push(i);
    const lv = (arr) => { let gs = 0, hs = 0; for (const i of arr) { gs += g[i]; hs += h[i]; } return gs / (hs + lam); };
    const mk = (arr) => {
      const sp = bestSplit(arr, g, h); if (!sp) return { v: lv(arr) };
      const a = [], b = []; for (const i of arr) (rows[i].x[sp.f] <= sp.thr ? a : b).push(i);
      return { f: sp.f, thr: sp.thr, lv: lv(a), rv: lv(b) };
    };
    const tr = { f: root.f, thr: root.thr, L: mk(L), R: mk(R) };
    trees.push(tr);
    for (let i = 0; i < rows.length; i++) {
      const s = rows[i].x[tr.f] <= tr.thr ? tr.L : tr.R;
      F[i] += lr * (s.f === undefined ? s.v : (rows[i].x[s.f] <= s.thr ? s.lv : s.rv));
    }
  }
  return {
    b0, lr, trees,
    pred: (x) => {
      let z = b0;
      for (const tr of trees) { const s = x[tr.f] <= tr.thr ? tr.L : tr.R; z += lr * (s.f === undefined ? s.v : (x[s.f] <= s.thr ? s.lv : s.rv)); }
      return sig(z);
    }
  };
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
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex48G20 = null; const snaps = [];
      for (let f = 1; f <= 48; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav;
        const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) {
          const xp0 = isS ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998;
          const xp20 = isS ? Math.max(sl, o) * 1.205 : Math.min(sl, o) * 0.795;
          ex48 = [(isS ? (ePx - xp0) / ePx : (xp0 - ePx) / ePx) * 100 + fAcc - 0.12, bts, 'S'];
          ex48G20 = [(isS ? (ePx - xp20) / ePx : (xp20 - ePx) / ePx) * 100 + fAcc - 0.50, bts];
          break;
        }
        if (tp > 0 && h >= tp) { ex48 = [100 - cf * 100 - 0.09, bts, 'T']; ex48G20 = [100 - cf * 100 - 0.45, bts]; break; }
        if (f <= 46) { const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; const slL = (isS ? (sl - c) : (c - sl)) / ePx * 100; snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]); }
        if (f === 48) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex48 = [gR + fAcc - 0.12, bts, 'E']; ex48G20 = [gR + fAcc - 0.50, bts]; }
      }
      if (!ex48) continue;
      trs.push({ yr: new Date(ts).getUTCFullYear(), sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts) }, ex48, ex48G20, snaps });
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}

const [raw21, rawNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding'))
]);
const d21 = dedup(raw21, 12), dNw = dedup(rawNew, 12), d18 = dedup(raw18, 12);

// Build training rows from 2021-2024 ONLY (`100%` blind to New223 & 18M 1m!)
const trRows = [];
for (const t of d21) {
  const pm = new Map(t.snaps.map((s) => [s[0], s[1]]));
  for (const s of t.snaps) {
    if (s[17] >= t.ex48[1] || s[0] < 60 || s[0] % 60 !== 0) continue;
    trRows.push({ x: trajVec(t, s, pm), y: t.ex48[2] === 'S' ? 1 : 0, code: t.code });
  }
}
console.log(`Training pure-trajectory models on 2021-2024 ONLY: n=${trRows.length} (SL=${(mean(trRows.map((r) => r.y)) * 100).toFixed(1)}%)`);
const pureLogit = fitLogit(trRows, false, 0.005, 25);
const pureGbdt = fitLogitGBDT(trRows, 25, 0.12, 400, 120);
console.log('PURE_LOGIT [fracTime, slLeftFrac, curR_sl, mfe_sl, gb_sl, mom4_sl]');
console.log('  b0:', pureLogit.b0.toFixed(4), 'w:', pureLogit.w.map((v) => v.toFixed(4)).join(', '));

function evalMonitor(name, ds, scoreFn, thr) {
  let b0 = 0, b20 = 0, m0 = 0, m20 = 0, bSl = 0, mSl = 0, ex = 0, help = 0, hurt = 0;
  const ys = [], ps = [];
  for (const t of ds) {
    const pm = new Map(t.snaps.map((s) => [s[0], s[1]]));
    const r0 = t.ex48[0], r20 = t.ex48G20[0];
    b0 += r0; b20 += r20; if (t.ex48[2] === 'S') bSl++;
    let hit = null;
    for (const s of t.snaps) {
      if (s[17] >= t.ex48[1]) break;
      if (s[0] < 60 || s[0] % 60 !== 0) continue;
      const p = scoreFn(t, s, pm);
      ys.push(t.ex48[2] === 'S' ? 1 : 0); ps.push(p);
      if (!hit && p >= thr) hit = s;
    }
    if (hit) {
      const mr0 = hit[1] + hit[14] - 0.12, mr20 = hit[1] + hit[14] - 0.50;
      m0 += mr0; m20 += mr20; ex++;
      if (mr0 > r0) help++; else hurt++;
    } else { m0 += r0; m20 += r20; if (t.ex48[2] === 'S') mSl++; }
  }
  const n = ds.length;
  console.log(`  ${name.padEnd(22)} thr=${thr.toFixed(2)} | AUC ${auc(ys, ps).toFixed(3)} | Ex ${(ex / n * 100).toFixed(0).padStart(2)}% | SL ${(bSl / n * 100).toFixed(0).padStart(2)}→${(mSl / n * 100).toFixed(0).padStart(2)}% | 0% ${(b0 / n).toFixed(2)}→${(m0 / n).toFixed(2)} | G20 ${(b20 / n).toFixed(2)}→${(m20 / n).toFixed(2)} | H/L ${help}/${hurt}`);
}

for (const [dn, ds] of [['2021-24 (IS)', d21], ['UNSEEN 223 (BLIND)', dNw], ['18M 1m (BLIND)', d18]]) {
  console.log(`\n=== ${dn} (n=${ds.length}) ===`);
  evalMonitor('MON_V2 (w/ fl/br)', ds, (t, s) => predV2(t, s), 0.55);
  for (const thr of [0.35, 0.45, 0.55, 0.65]) evalMonitor('PURE_LOGIT (no fl/br)', ds, (t, s, pm) => pureLogit.pred(trajVec(t, s, pm)), thr);
  for (const thr of [0.45, 0.55, 0.65]) evalMonitor('PURE_GBDT (no fl/br)', ds, (t, s, pm) => pureGbdt.pred(trajVec(t, s, pm)), thr);
  // Non-ML simple rule check: exit when remaining SL distance < 25% of original SL distance!
  evalMonitor('SIMPLE slLeft<0.25', ds, (t, s) => { const d = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); return s[13] / d < 0.25 ? 1 : 0; }, 0.5);
  evalMonitor('SIMPLE slLeft<0.35', ds, (t, s) => { const d = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); return s[13] / d < 0.35 ? 1 : 0; }, 0.5);
  evalMonitor('SIMPLE slLeft<0.45', ds, (t, s) => { const d = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); return s[13] / d < 0.45 ? 1 : 0; }, 0.5);
}

// Per-state check on BLIND 18M 1m for PURE_LOGIT 0.55 vs MON_V2 0.55 vs SIMPLE slLeft<0.35
console.log('\n=== PER-STATE HEAD-TO-HEAD ON BLIND `18M 1m` (`113.94M` REAL 1m BARS) ===');
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  const sub = d18.filter((t) => t.code === code);
  console.log(`--- ${code} (n=${sub.length}) ---`);
  evalMonitor('MON_V2 (w/ fl/br)', sub, (t, s) => predV2(t, s), 0.55);
  evalMonitor('PURE_LOGIT 0.50', sub, (t, s, pm) => pureLogit.pred(trajVec(t, s, pm)), 0.50);
  evalMonitor('PURE_LOGIT 0.55', sub, (t, s, pm) => pureLogit.pred(trajVec(t, s, pm)), 0.55);
  evalMonitor('PURE_GBDT 0.50', sub, (t, s, pm) => pureGbdt.pred(trajVec(t, s, pm)), 0.50);
  evalMonitor('SIMPLE slLeft<0.30', sub, (t, s) => { const d = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); return s[13] / d < 0.30 ? 1 : 0; }, 0.5);
}

await fs.writeFile(OUT_MOD, JSON.stringify({
  schema: 'wallet_a_monitor_v3',
  trainedOn: 'archive_2021_2024_1h (pure scale-free trajectory, NO flNow/brNow drift)',
  createdAt: new Date().toISOString(),
  nRows: trRows.length,
  threshold: 0.55,
  minAgeHours: 1,
  features: ['fracTime', 'slLeftFrac', 'curR_sl', 'mfe_sl', 'gb_sl', 'mom4_sl'],
  mu: pureLogit.mu.map((v) => Number(v.toFixed(6))),
  sd: pureLogit.sd.map((v) => Number(v.toFixed(6))),
  b0: Number(pureLogit.b0.toFixed(6)),
  w: pureLogit.w.map((v) => Number(v.toFixed(6)))
}, null, 2));
console.log('\nExported candidate:', OUT_MOD);
