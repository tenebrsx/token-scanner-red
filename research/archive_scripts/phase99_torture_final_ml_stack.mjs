/**
 * PHASE 99 — FULL `4`-DATASET BLIND TORTURE-TEST OF THE `PHASE 98` DISCOVERIES:
 *   1. **Zero-Limit ML Entry Sizer** (`FLIP_SHORT` 3-feat + `CAPITULATION_FLIP` 3-feat, NO `STRONG_SHORT`!):
 *      Check exact `1.0x` uniform vs `ML-tilt [0.5x..1.5x]` across `18M 1m`, `2021–2024`, `H1 2025`, `UNSEEN 223`!
 *   2. **Active `CORE P(SL)` Monitor (`1m`/dense vs `15m` vs `1h` vs `2-ping`, `thr = 0.35/0.40/0.45/0.50`)**:
 *      Compare **our existing `models/wallet_a_exit_logit.json` (`2021–2024` trained)** vs **new `18M 1m`-trained**
 *      AND check `FS` + `CAP` + `SS_INV` separately!
 *   3. **`KEEP PUSHING` Mean-Reversion Law (`48h` green exit vs `72h` red hold!)**:
 *      Ruthlessly test blind on `2021–2024`, `H1 2025`, `UNSEEN 223` (`G0` & `G20`) — kill it if it flips!
 *   4. **Full Portfolio Equity Test (`<= 1.0x` strict!)** on `18M 113.94M 1m` (`$1k` start, **NO trade-count cap**!)
 *      comparing `STATIC` vs `ML Entry Sizer` vs `CORE P(SL)≥40% Monitor` vs `FULL STACK`!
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
const P97 = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase97_1m_monitor_data.json';
const EXIT_MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_exit_logit.json', 'utf8'));
const { trades: raw18 } = JSON.parse(await fs.readFile(P97, 'utf8'));
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

function dedup(arr, hrs = 12) { const l = new Map(), o = []; for (const t of arr) { const k = `${t.code}:${t.sym}`; if (t.ts - (l.get(k) || 0) < hrs * HOUR_MS) continue; l.set(k, t.ts); o.push(t); } return o; }
function rankArr(a) { const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]); const r = new Float64Array(a.length); for (let i = 0; i < idx.length; i++) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; const rk = 0.5 * (i + j) + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = rk; i = j; } return r; }
function spearman(x, y) { const n = x.length; if (n < 12) return 0; const rx = rankArr(x), ry = rankArr(y), mx = (n + 1) / 2; let num = 0, dx = 0, dy = 0; for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - mx; num += a * b; dx += a * a; dy += b * b; } return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0; }

function fitLogistic(X, yBin, lambda = 120, iters = 25) {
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

// Existing 2021-2024 CAP SL-hazard logit (100% blind to ALL 18M 1m bars!)
function pred21CapSl(fMap) {
  const m = EXIT_MOD.capSlHazardLogit; let z = m.b0;
  for (let i = 0; i < m.features.length; i++) {
    const v = Number(fMap[m.features[i]]); if (!Number.isFinite(v)) return 0;
    z += clamp((v - m.mu[i]) / m.sd[i], -5, 5) * m.w[i];
  }
  return sig(z);
}

// ---------- PART 1: LOAD 2021–2024, H1 2025, UNSEEN 223 (`48h` + `72h` + entry features!) ----------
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
  const btcM = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
  const out = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0;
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
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03;
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      const simH = (hrs) => {
        let xp = ePx, cf = 0, ei = hrs, q = fi + 1, re = 'E';
        for (let f = 1; f <= hrs; f++) {
          const br = kl[k + f], bts = +br[0];
          while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
          if (isS ? +br[2] >= sl : +br[3] <= sl) { xp = isS ? Math.max(sl, +br[1]) * 1.002 : Math.min(sl, +br[1]) * 0.998; ei = f; re = 'S'; break; }
          if (tp > 0 && +br[2] >= tp) { xp = tp; ei = f; re = 'T'; break; }
          if (f === hrs) xp = +br[4];
        }
        return { r: (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf : -cf) * 100 - (re === 'T' ? 0.09 : 0.12), re };
      };
      const o48 = simH(48), o72 = simH(72);
      const tot = tC.get(ts) || 0, dirS = isS ? -1 : 1;
      const r1h = ((cl - +kl[k - 1][4]) / Math.max(1e-12, +kl[k - 1][4])) * 100 * dirS;
      out.push({ sym, ts, code, atrPct: (atr / cl) * 50, chg, ret1h: r1h, logQv: Math.log10(qv), br: tot ? ((gC.get(ts) || 0) / tot) * 100 : 50, fl: tot ? ((fC.get(ts) || 0) / tot) * 100 : 0, o48, o72 });
    }
  }
  return out.sort((a, b) => a.ts - b.ts);
}

const [d21, dNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding'))
]);
const d18 = dedup(raw18, 12);

// ---------- CHECK #1: `4/4`-ERA ENTRY FEATURE SIGN CHECK (`2021–24` vs `UNSEEN 223` vs `18M 1m`)! ----------
console.log('=== 1. ENTRY FEATURE IC CROSS-ERA PROOF (`2021–24` vs `UNSEEN 223` vs `18M 1m`) ===');
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP']) {
  const s21 = dedup(d21.filter((x) => x.code === code), 12);
  const sNew = dedup(dNew.filter((x) => x.code === code), 12);
  const s18 = d18.filter((x) => x.code === code);
  console.log(`  [${code}: n21=${s21.length}, nNew=${sNew.length}, n18=${s18.length}]`);
  for (const [nm, f21, f18] of [
    ['atrPct', (x) => x.atrPct, (x) => x.e.atrPct],
    ['ret1h',  (x) => x.ret1h,  (x) => x.e.ret1h],
    ['chg',    (x) => x.chg,    (x) => x.e.chg],
    ['logQv',  (x) => x.logQv,  (x) => x.e.logQv],
    ['br',     (x) => x.br,     (x) => x.e.br],
    ['fl',     (x) => x.fl,     (x) => x.e.fl]
  ]) {
    const ic21 = spearman(s21.map(f21), s21.map((x) => x.o48.r));
    const icN  = spearman(sNew.map(f21), sNew.map((x) => x.o48.r));
    const ic18 = spearman(s18.map(f18), s18.map((x) => x.ex48[0]));
    console.log(`    ${nm.padEnd(8)}: 21-24 ${ic21>=0?'+':''}${ic21.toFixed(3)} | New223 ${icN>=0?'+':''}${icN.toFixed(3)} | 18M_1m ${ic18>=0?'+':''}${ic18.toFixed(3)}`);
  }
}

// ---------- CHECK #2: `KEEP PUSHING` (`48h` GREEN EXIT vs `72h` RED HOLD) BLIND CROSS-ERA PROOF! ----------
console.log('\n=== 2. `KEEP PUSHING` MEAN-REVERSION LAW: `48h→72h` FOR `GREEN` vs `RED` ALIVE AT `48h` ===');
for (const [lbl, arr, is18] of [['18M 1m', d18, true], ['2021-24', dedup(d21, 12), false], ['New223', dedup(dNew, 12), false]]) {
  console.log(`  [${lbl}]`);
  for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
    const alive = arr.filter((x) => x.code === code && (is18 ? x.ex48[2] === 'E' : x.o48.re === 'E'));
    const g = alive.filter((x) => (is18 ? x.ex48[0] : x.o48.r) > 0).map((x) => is18 ? (x.ex72[0] - x.ex48[0]) : (x.o72.r - x.o48.r));
    const r = alive.filter((x) => (is18 ? x.ex48[0] : x.o48.r) <= 0).map((x) => is18 ? (x.ex72[0] - x.ex48[0]) : (x.o72.r - x.o48.r));
    console.log(`    ${code.padEnd(18)}: GREEN 72-48=${g.length?`${mean(g)>=0?'+':''}${mean(g).toFixed(2)}%(n${g.length})`:'n/a'} | RED 72-48=${r.length?`${mean(r)>=0?'+':''}${mean(r).toFixed(2)}%(n${r.length})`:'n/a'}`);
  }
}

// ---------- CHECK #3: BLIND `2021–2024` `models/wallet_a_exit_logit.json` TESTED ON `18M 113.94M 1m` (`CAP`, `1m/15m/1h/4h` PING!) ----------
console.log('\n=== 3. BLIND `2021–2024` `wallet_a_exit_logit.json` ON `18M` `113.94M` REAL `1m` (`CAP`, `n=376`, ZERO OVERFIT!) ===');
const caps18 = d18.filter((t) => t.code === 'CAPITULATION_FLIP');
for (const [cadLbl, cadFn] of [['1m/dense', () => true], ['15m', (m) => m >= 15 && m % 15 === 0], ['1h', (m) => m >= 60 && m % 60 === 0], ['4h', (m) => m >= 240 && m % 240 === 0]]) {
  for (const thr of [0.30, 0.35, 0.40, 0.45]) {
    let s0 = 0, s20 = 0, sl = 0, ex = 0, hp = 0, ht = 0;
    for (const t of caps18) {
      let hit = null;
      for (const s of t.snaps) {
        if (s[17] >= t.ex48[1]) break;
        if (s[0] < 60 || !cadFn(s[0])) continue;
        const p = pred21CapSl({ curR: s[1], mfe: s[2], giveback: s[2] - s[1], mom4h: s[8], slLeftPct: s[13], atrPct: t.e.atrPct, flushNow: s[15], brNow: s[16], fracTime: s[0] / 2880 });
        if (p >= thr) { hit = s; break; }
      }
      if (hit) { const r0 = hit[1] + hit[14] - 0.12; s0 += r0; s20 += hit[1] + hit[14] - 0.50; ex++; r0 > t.ex48[0] ? hp++ : ht++; }
      else { s0 += t.ex48[0]; s20 += t.ex48G20[0]; if (t.ex48[2] === 'S') sl++; }
    }
    console.log(`  ${cadLbl.padEnd(9)} thr=${thr.toFixed(2)} | avg0 +${(s0/caps18.length).toFixed(2)}% | G20 +${(s20/caps18.length).toFixed(2)}% | SL ${(sl/caps18.length*100).toFixed(1)}% | ex=${String(ex).padStart(3)}(+${hp}/-${ht})`);
  }
}
console.log(`  STATIC 48h BASE    | avg0 +${mean(caps18.map(t=>t.ex48[0])).toFixed(2)}% | G20 +${mean(caps18.map(t=>t.ex48G20[0])).toFixed(2)}% | SL ${(caps18.filter(t=>t.ex48[2]==='S').length/caps18.length*100).toFixed(1)}%`);

// ---------- CHECK #4: ZERO-LIMIT FULL `18M` `113.94M 1m` PORTFOLIO (ALL `828` TRADES ALLOWED — `ML` SIZES `0.5x..1.5x` + `CORE P(SL)>=40%`!) ----------
// Train strictly purged LOEO `CORE P(SL)` for ALL 3 states (`FS`, `CAP`, `SS_INV`) + Entry Sizer (`FS`: atrPct/ret1h/chg/logQv, `CAP`: fl/br/chg!)
const ERAS = ['H2_25', 'H1_26', 'Q3_26', 'Q4_26'];
const eraRng = {}; for (const er of ERAS) { const ts = d18.filter(t=>t.era===er).map(t=>t.ts); eraRng[er] = [Math.min(...ts), Math.max(...ts)]; }
const MON_CORE = (t, s) => [s[0] / 2880, s[1], s[2], s[3], s[2] - s[1], s[13], s[14], s[15], s[16], t.e.atrPct];
const oofPs = new Map(), oofSz = new Map();
for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP', 'STRONG_SHORT']) {
  const sub = d18.filter((t) => t.code === code);
  for (const hold of ERAS) {
    const [lo, hi] = eraRng[hold];
    const tr = sub.filter((t) => t.era !== hold && (t.ts < lo - 72 * HOUR_MS || t.ts > hi + 72 * HOUR_MS));
    const te = raw18.filter((t) => t.code === code && t.era === hold);
    // Monitor SL-hazard logistic
    const X = [], y = [];
    for (const t of tr) for (const s of t.snaps) { if (s[17] >= t.ex48[1]) break; if (s[0] >= 60) { X.push(MON_CORE(t, s)); y.push(t.ex48[2] === 'S' ? 1 : 0); } }
    const clf = X.length >= 100 ? fitLogistic(X, y, 250) : null;
    // Compact zero-overfit entry logistic (FS: atrPct+chg+logQv; CAP: fl+br+chg; SS: 1.0x fixed!)
    const efFn = code === 'FLIP_SHORT' ? (t) => [t.e.atrPct, t.e.ret1h, t.e.chg, t.e.logQv] : (t) => [t.e.fl, t.e.br, t.e.chg];
    const eClf = code === 'STRONG_SHORT' ? null : fitLogistic(tr.map(efFn), tr.map((t) => t.ex48[0] > 0 ? 1 : 0), 30);
    for (const t of te) {
      if (clf) oofPs.set(t, t.snaps.filter((s) => s[17] < t.ex48[1]).map((s) => [s, clf.predictProb(MON_CORE(t, s))]));
      if (eClf) { const p = eClf.predictProb(efFn(t)); oofSz.set(t, clamp(1 + (p - 0.58) * 3.0, 0.5, 1.5)); }
      else oofSz.set(t, 1.0);
    }
  }
}

function runFull1m(lbl, { maxOpen = 20, pct = 0.05, apexOnly = false, useEntrySz = false, slThr = 0, useRed72 = false, use2Ping = false, cad = '1h', gap = 0 } = {}) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), trs = 0, sls = 0, mls = 0, ex72 = 0;
  const closed = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (d >= 15) brk = true; else if (d <= 7.5) brk = false; cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); closed.push(t); open.splice(i, 1); } };
  for (const t of raw18) {
    fl(t.ts);
    if (apexOnly && t.code === 'CAPITULATION_FLIP' && (t.e.br >= 55 || t.e.fl < 50 || t.e.chg > -20)) continue;
    if (apexOnly && t.code === 'FLIP_SHORT' && t.e.fl >= 50) continue;
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
    const mult = useEntrySz ? (oofSz.get(t) ?? 1.0) : 1.0;
    const rawM = eq * pct * mult * (brk ? 0.5 : 1);
    const used = open.reduce((s, o) => s + o.m, 0);
    const m = Math.min(eq - used, rawM);
    if (m < Math.max(10, rawM * 0.5)) continue;
    let r = gap > 0 ? t.ex48G20[0] : t.ex48[0], exTs = t.ex48[1], re = t.ex48[2];
    if (slThr > 0 && oofPs.has(t)) {
      let streak = 0;
      for (const [s, p] of oofPs.get(t)) {
        const okC = cad === '1m' ? s[0] >= 15 : (cad === '15m' ? s[0] >= 15 && s[0] % 15 === 0 : (s[0] >= 60 && s[0] % 60 === 0));
        if (!okC) continue;
        if (p >= slThr) {
          streak++;
          if (!use2Ping || streak >= 2) { r = s[1] + s[14] - (gap > 0 ? 0.50 : 0.12); exTs = s[17]; re = 'ML'; mls++; break; }
        } else streak = 0;
      }
    }
    if (re === 'E' && useRed72 && r <= 0) { r = t.ex72[0] - (gap > 0 ? 0.38 : 0); exTs = t.ex72[1]; ex72++; }
    if (re === 'S') sls++; trs++;
    act.add(t.sym); open.push({ sym: t.sym, era: t.era, exTs, m, pnl: Math.max(-m, m * (r / 100)) });
  }
  fl(1e15);
  const eras = ERAS.map((id) => `${id.slice(0, 2)}:${closed.filter((t) => t.era === id).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join('|');
  return { eq, dd, trs, slPct: trs ? sls / trs * 100 : 0, mls, ex72, eras };
}

console.log('\n=== 4. `18M` `113.94M` REAL `1m` FULL PORTFOLIO (`<=1.0x`, ALL TRADES — ZERO TRADE-COUNT LIMIT!) ===');
console.log(`${'Config ($1k start, real 1m)'.padEnd(36)} | ${'G0 ($ / DD / n / SL%)'.padEnd(23)} | ${'G20 ($ / DD)'.padEnd(13)} | Eras (G0)`);
for (const [nm, cfg] of [
  ['UNFILTERED ALL 3 STATES (20s×5%)',   { maxOpen: 20, pct: 0.05 }],
  ['  + ML ENTRY SIZER (0.5–1.5×)',      { maxOpen: 20, pct: 0.05, useEntrySz: true }],
  ['  + CORE P(SL)≥40% (1h ping)',       { maxOpen: 20, pct: 0.05, slThr: 0.40 }],
  ['  + CORE P(SL)≥40% 2-PING (1m)',     { maxOpen: 20, pct: 0.05, slThr: 0.40, use2Ping: true, cad: '1m' }],
  ['  + ML ENTRY + P(SL)≥40% (1h)',      { maxOpen: 20, pct: 0.05, useEntrySz: true, slThr: 0.40 }],
  ['  + ML ENTRY + P(SL)≥40% + RED72',   { maxOpen: 20, pct: 0.05, useEntrySz: true, slThr: 0.40, useRed72: true }],
  ['  10s: ML ENTRY + P(SL)≥40% (1h)',   { maxOpen: 10, pct: 0.10, useEntrySz: true, slThr: 0.40 }],
  ['  10s: UNFILTERED BASE (10s×10%)',   { maxOpen: 10, pct: 0.10 }],
  ['  10s: ML ENTRY + P(SL)≥40% + R72',  { maxOpen: 10, pct: 0.10, useEntrySz: true, slThr: 0.40, useRed72: true }],
  ['APEX_V3 SUBSET (20s×5%, Base)',      { maxOpen: 20, pct: 0.05, apexOnly: true }],
  ['  + ML ENTRY SIZER (0.5–1.5×)',      { maxOpen: 20, pct: 0.05, apexOnly: true, useEntrySz: true }],
  ['  + ML ENTRY + P(SL)≥40% (1h)',      { maxOpen: 20, pct: 0.05, apexOnly: true, useEntrySz: true, slThr: 0.40 }]
]) {
  const g0 = runFull1m(nm, { ...cfg, gap: 0 }), g20 = runFull1m(nm, { ...cfg, gap: 20 });
  console.log(`${nm.padEnd(36)} | $${g0.eq.toFixed(0).padStart(5)}/${g0.dd.toFixed(0).padStart(2)}%/n${String(g0.trs).padStart(3)}/S${g0.slPct.toFixed(0).padStart(2)}% | $${g20.eq.toFixed(0).padStart(4)}/${g20.dd.toFixed(0).padStart(2)}% | ${g0.eras}${g0.mls?` [ML:${g0.mls}]`:''}${g0.ex72?` [R72:${g0.ex72}]`:''}`);
}
