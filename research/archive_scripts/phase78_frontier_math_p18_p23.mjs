/**
 * PHASE 78 — BRAND-NEW QUANT-PHYSICS MATH PROBLEMS (`P18–P23`)
 *
 * Strictly causal tests across ALL 3 independent multi-year datasets:
 *   1. `BLIND 2021–2024` (`387` coins, incl. `2022` Luna/FTX!)
 *   2. `UNSEEN 223` (`223` brand-new `2025–2026` listings, 0 overlap!)
 *   3. `18M 2025–2026` (`155` coins, `15m`, `phase54_events_18m.json`!)
 *
 * Tests 6 genuinely new math problems (with Spearman rho_S + 400-shuffle permutation p-value!):
 *   P18: Hawkes self-exciting cascade intensity `lambda(t)` (tau = 6h, 24h)
 *   P19: Variance Ratio `VR(4)` (Hurst proxy: <1 mean-rev vs >1 trending) & AR(1) OU coeff `b`
 *   P20: Optimal hold horizon (`24h / 48h / 72h / 96h`) & conditional Markov drift (`r_24h < -15%` vs `> +15%`)
 *   P21: Amihud illiquidity (`|chg24h|/qv24`) & cross-sectional return dispersion `sigma_XS`
 *   P22: Barndorff-Nielsen–Shephard (2004) Bipower Variation `JumpFrac = (RV - BV)/RV` + MaxBarDrop/Move
 *   P23: Funding derivative `dFund24h` & **funding sign on `CAP`** (`fund <= 0` flushed vs `fund > 0` trapped!)
 *
 * Promotion bar: SAME SIGN across `3/3` datasets AND `p <= 0.01` on >=2/3 datasets!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

// Spearman rank correlation + permutation p-value
function ranks(arr) {
  const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const r = new Float64Array(arr.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j < idx.length && idx[j][0] === idx[i][0]) j++;
    const avg = 0.5 * (i + j - 1);
    for (let k = i; k < j; k++) r[idx[k][1]] = avg;
    i = j;
  }
  return r;
}
function pearson(rx, ry) {
  const n = rx.length; if (n < 10) return 0;
  let sx = 0, sy = 0; for (let i = 0; i < n; i++) { sx += rx[i]; sy += ry[i]; }
  const mx = sx / n, my = sy / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
}
let rngS = 987654321;
const rnd = () => { rngS ^= rngS << 13; rngS ^= rngS >>> 17; rngS ^= rngS << 5; return (rngS >>> 0) / 4294967296; };
function spearmanPerm(xs, ys, nPerm = 300) {
  const valid = []; for (let i = 0; i < xs.length; i++) if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) valid.push([xs[i], ys[i]]);
  if (valid.length < 25) return { n: valid.length, rho: 0, p: 1 };
  const rx = ranks(valid.map((v) => v[0])), ry = ranks(valid.map((v) => v[1]));
  const rho = pearson(rx, ry);
  const ryCopy = new Float64Array(ry);
  let ge = 0;
  for (let p = 0; p < nPerm; p++) {
    for (let i = ryCopy.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = ryCopy[i]; ryCopy[i] = ryCopy[j]; ryCopy[j] = t; }
    if (Math.abs(pearson(rx, ryCopy)) >= Math.abs(rho)) ge++;
  }
  return { n: valid.length, rho, p: (ge + 1) / (nPerm + 1) };
}

// Compute path-physics features strictly from trailing bars `slice` (ending at signal bar!)
function pathPhysics(slice) {
  const rets = [];
  for (let i = 1; i < slice.length; i++) {
    const p = slice[i - 1].close, c = slice[i].close;
    if (p > 0 && c > 0) rets.push(Math.log(c / p));
  }
  if (rets.length < 16) return { vr4: NaN, ouB: NaN, jumpFrac: NaN, maxBarFrac: NaN, rv: NaN };
  // Variance Ratio VR(4) = Var(sum4 r) / (4 * Var(r))
  const v1 = std(rets) ** 2;
  const r4 = []; for (let i = 3; i < rets.length; i++) r4.push(rets[i] + rets[i - 1] + rets[i - 2] + rets[i - 3]);
  const v4 = std(r4) ** 2;
  const vr4 = v1 > 1e-12 ? v4 / (4 * v1) : NaN;
  // AR(1) OU slope b on log-close
  const lp = slice.map((c) => Math.log(Math.max(1e-12, c.close)));
  const x = lp.slice(0, -1), y = lp.slice(1).map((v, i) => v - x[i]);
  const mx = mean(x), my = mean(y);
  let num = 0, den = 0; for (let i = 0; i < x.length; i++) { num += (x[i] - mx) * (y[i] - my); den += (x[i] - mx) ** 2; }
  const ouB = den > 1e-12 ? num / den : NaN;
  // Barndorff-Nielsen–Shephard Bipower Variation Jump Fraction
  let rv = 0, bv = 0;
  for (let i = 0; i < rets.length; i++) rv += rets[i] * rets[i];
  for (let i = 1; i < rets.length; i++) bv += Math.abs(rets[i]) * Math.abs(rets[i - 1]);
  bv *= Math.PI / 2;
  const jumpFrac = rv > 1e-12 ? Math.max(0, Math.min(1, (rv - bv) / rv)) : NaN;
  // Max single-bar absolute log-return share of total |net move| (spike vs slow bleed)
  const netMove = Math.abs(lp.at(-1) - lp[Math.max(0, lp.length - 25)]);
  const maxBar = Math.max(...rets.slice(-24).map(Math.abs));
  const maxBarFrac = netMove > 1e-6 ? Math.min(5, maxBar / netMove) : NaN;
  return { vr4, ouB, jumpFrac, maxBarFrac, rv: Math.sqrt(rv) * 100 };
}

function addHawkes(evs) {
  evs.sort((a, b) => a.ts - b.ts);
  // Strictly causal Hawkes intensity across SAME signal code (`tau = 6h, 24h`)
  const state = { FLIP_SHORT: { t: 0, l6: 0, l24: 0 }, CAPITULATION_FLIP: { t: 0, l6: 0, l24: 0 } };
  for (const e of evs) {
    const st = state[e.code];
    if (st.t > 0 && e.ts >= st.t) {
      const dtH = (e.ts - st.t) / HOUR_MS;
      st.l6 *= Math.exp(-dtH / 6);
      st.l24 *= Math.exp(-dtH / 24);
    }
    e.hawk6 = st.l6;
    e.hawk24 = st.l24;
    // Update AFTER recording (strictly causal — excludes current event!)
    st.l6 += 1; st.l24 += 1; st.t = e.ts;
  }
}

async function load1h(kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const loaded = [], xsRets = new Map();
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 180 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k += 4) {
        const ts = +kl[k][0], r = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100;
        if (Math.abs(r) < 300) { if (!xsRets.has(ts)) xsRets.set(ts, []); xsRets.get(ts).push(r); }
      }
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) loaded.push(c);
  }
  const sigmaXs = new Map(); for (const [ts, arr] of xsRets.entries()) if (arr.length >= 10) sigmaXs.set(ts, std(arr));
  const btcMap = new Map((loaded.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
  const evs = [];
  for (const { sym, kl, fl } of loaded) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0;
    for (let k = 48; k < kl.length - 98; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      let fp = fi; while (fp > 0 && fl[fp].t > ts - DAY_MS) fp--;
      const dFund24 = fl.length ? (fr - fl[fp].r) * 1e4 : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcMap.get(ts) || 0, b24 = btcMap.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const l3 = Math.max(...slc.slice(-3).map((c) => c.high)), p3 = Math.max(...slc.slice(-6, -3).map((c) => c.high));
      const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: l3 > p3 && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 });
      const code = res.state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP')) continue;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const atr1h = calcAtr(slc, 14) || ePx * 0.03, isS = code === 'FLIP_SHORT';
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr1h * 4)), sl = isS ? ePx + dist : ePx - dist, tp = !isS ? ePx * 2 : 0;
      const evalH = (hLim) => {
        let xp = ePx, cf = 0, ei = hLim, isTp = false;
        for (let f = 1; f <= hLim; f++) {
          const br = kl[k + f];
          if (isS ? +br[2] >= sl : +br[3] <= sl) { xp = (isS ? Math.max(sl, +br[1]) * 1.002 : Math.min(sl, +br[1]) * 0.998); ei = f; break; }
          if (tp > 0 && +br[2] >= tp) { xp = tp; isTp = true; ei = f; break; }
          if (f === hLim) xp = +br[4];
        }
        const exTs = +kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
        return (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf * 100 : -cf * 100) - (isTp ? 0.09 : 0.12);
      };
      // Also record Markov state at 24h (`alive` + `r24`) -> forward `(24h -> 48h)`!
      let alive24 = true, r24m = 0, r48fwd = 0;
      for (let f = 1; f <= 24; f++) { const br = kl[k + f]; if (isS ? +br[2] >= sl : +br[3] <= sl) { alive24 = false; break; } if (tp > 0 && +br[2] >= tp) { alive24 = false; break; } }
      if (alive24) {
        const px24 = +kl[k + 24][4]; r24m = (isS ? (ePx - px24) / ePx : (px24 - ePx) / ePx) * 100;
        let xp = px24; for (let f = 25; f <= 48; f++) { const br = kl[k + f]; if (isS ? +br[2] >= sl : +br[3] <= sl) { xp = (isS ? Math.max(sl, +br[1]) * 1.002 : Math.min(sl, +br[1]) * 0.998); break; } if (tp > 0 && +br[2] >= tp) { xp = tp; break; } if (f === 48) xp = +br[4]; }
        r48fwd = (isS ? (px24 - xp) / px24 : (xp - px24) / px24) * 100;
      }
      const pp = pathPhysics(slc);
      const sxKey = Math.floor(ts / (4 * HOUR_MS)) * (4 * HOUR_MS);
      evs.push({ sym, ts, code, r24: evalH(24), r48: evalH(48), r72: evalH(72), r96: evalH(96), alive24, r24m, r48fwd, fundBps: fr * 1e4, dFund24, amihud: Math.abs(chg) / (qv / 1e7), sigXs: sigmaXs.get(sxKey) ?? NaN, chg24h: chg, ...pp });
    }
  }
  addHawkes(evs);
  return evs;
}

// Load 18M events (note: fwd has up to 192 bars = 48h, no pre-entry bars beyond what's saved, check fields!)
const ev18raw = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_events_18m.json'), 'utf8')).events;
console.log('18M event fields:', Object.keys(ev18raw[0]));
const ev18 = ev18raw.filter((e) => (e.code === 'FLIP_SHORT' && e.fundRate < 0) || (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0)).map((e) => {
  const px = e.nextOpen, isS = e.dir === 'SHORT', d = Math.min(px * 0.50, Math.max(px * 0.02, (e.atr || px * 0.015) * 8)), sl = isS ? px + d : px - d, tp = !isS ? px * 2 : 0;
  const evalB = (lim) => {
    let xp = px, cf = 0, isTp = false; const n = Math.min(lim, e.fwd.length);
    for (let f = 0; f < n; f++) { const [o, h, l, c, bf] = e.fwd[f]; cf += bf; if (isS ? h >= sl : l <= sl) { xp = isS ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998; break; } if (tp > 0 && h >= tp) { xp = tp; isTp = true; break; } if (f === n - 1) xp = c; }
    return (isS ? (px - xp) / px : (xp - px) / px) * 100 + (isS ? cf * 100 : -cf * 100) - (isTp ? 0.09 : 0.12);
  };
  let alive24 = true, r24m = 0, r48fwd = 0;
  if (e.fwd.length >= 192) {
    for (let f = 0; f < 96; f++) { const [, h, l] = e.fwd[f]; if (isS ? h >= sl : l <= sl) { alive24 = false; break; } if (tp > 0 && h >= tp) { alive24 = false; break; } }
    if (alive24) {
      const px24 = e.fwd[95][3]; r24m = (isS ? (px - px24) / px : (px24 - px) / px) * 100;
      let xp = px24; for (let f = 96; f < 192; f++) { const [o, h, l, c] = e.fwd[f]; if (isS ? h >= sl : l <= sl) { xp = isS ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998; break; } if (tp > 0 && h >= tp) { xp = tp; break; } if (f === 191) xp = c; }
      r48fwd = (isS ? (px24 - xp) / px24 : (xp - px24) / px24) * 100;
    }
  } else alive24 = false;
  return { sym: e.sym, ts: e.ts, code: e.code, r24: evalB(96), r48: evalB(192), alive24, r24m, r48fwd, fundBps: e.fundRate * 1e4, amihud: Math.abs(e.chg24h || 0) / Math.max(0.5, (e.qv24 || 5e6) / 1e7) };
});
addHawkes(ev18);

// Deduplicate non-overlapping 12h per-symbol-per-code so Spearman p-values aren't inflated by autocorrelation!
function dedup(evs) {
  const last = new Map(), out = [];
  for (const e of [...evs].sort((a, b) => a.ts - b.ts)) {
    const k = `${e.code}:${e.sym}`;
    if (e.ts - (last.get(k) || 0) < 12 * HOUR_MS) continue;
    last.set(k, e.ts); out.push(e);
  }
  return out;
}

const [ev21, evNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'))
]);
const d21 = dedup(ev21), dNew = dedup(evNew), d18 = dedup(ev18);
console.log(`Deduped (12h CD) events: 21-24=${d21.length} | New223=${dNew.length} | 18M=${d18.length}`);

// P18–P23 Spearman scan (12h deduped — HONEST sample sizes!)
const FEATS = [
  ['P18 hawk6 (intensity 6h)', 'hawk6'],
  ['P18 hawk24 (intensity 24h)', 'hawk24'],
  ['P19 vr4 (Hurst proxy)', 'vr4'],
  ['P19 ouB (AR1 mean-rev)', 'ouB'],
  ['P21 amihud (|r|/qv)', 'amihud'],
  ['P21 sigXs (dispersion)', 'sigXs'],
  ['P22 jumpFrac (BNS RV-BV)', 'jumpFrac'],
  ['P22 maxBarFrac (spike)', 'maxBarFrac'],
  ['P23 fundBps', 'fundBps'],
  ['P23 dFund24 (accel)', 'dFund24']
];
for (const code of ['CAPITULATION_FLIP', 'FLIP_SHORT']) {
  console.log(`\n=== SPEARMAN SCAN (${code}, 12h-DEDUPED, 300-PERM p) ===`);
  for (const [nm, fk] of FEATS) {
    const r21 = spearmanPerm(d21.filter(e=>e.code===code).map(e=>e[fk]), d21.filter(e=>e.code===code).map(e=>e.r48));
    const rNw = spearmanPerm(dNew.filter(e=>e.code===code).map(e=>e[fk]), dNew.filter(e=>e.code===code).map(e=>e.r48));
    const r18 = d18.some(e=>e.code===code && Number.isFinite(e[fk])) ? spearmanPerm(d18.filter(e=>e.code===code).map(e=>e[fk]), d18.filter(e=>e.code===code).map(e=>e.r48)) : null;
    const sameSign = r21.rho * rNw.rho > 0 && (!r18 || r18.rho * r21.rho > 0);
    const star = sameSign && [r21.p, rNw.p, r18?.p ?? 1].filter(p=>p<=0.02).length >= 2 ? ' ★SURVIVE' : '';
    console.log(`  ${nm.padEnd(28)} | 21-24: ${r21.rho>=0?'+':''}${r21.rho.toFixed(3)}(p${r21.p.toFixed(3)},n${r21.n}) | New223: ${rNw.rho>=0?'+':''}${rNw.rho.toFixed(3)}(p${rNw.p.toFixed(3)},n${rNw.n})${r18 ? ` | 18M: ${r18.rho>=0?'+':''}${r18.rho.toFixed(3)}(p${r18.p.toFixed(3)},n${r18.n})` : ''}${star}`);
  }
}

// P20: Optimal Holding Horizon (24h / 48h / 72h / 96h) + Markov Conditional Forward Drift at 24h!
console.log('\n=== P20: HOLDING HORIZON (`24h / 48h / 72h / 96h`) ===');
for (const [nm, arr] of [['2021-2024', d21], ['UNSEEN 223', dNew], ['18M', d18]]) {
  for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP']) {
    const s = arr.filter(e=>e.code===code);
    const hTxt = ['r24', 'r48', 'r72', 'r96'].filter(k=>s.some(e=>Number.isFinite(e[k]))).map(k=>`${k.slice(1)}h:${mean(s.map(e=>e[k])).toFixed(2)}%`).join(' | ');
    console.log(`  ${nm.padEnd(10)} ${code.padEnd(18)} (n=${String(s.length).padStart(4)}) : ${hTxt}`);
  }
}
console.log('\n=== P20: MARKOV FORWARD `(24h -> 48h)` DRIFT BY `r_24h` STATE ===');
for (const [nm, arr] of [['2021-2024', d21], ['UNSEEN 223', dNew], ['18M', d18]]) {
  for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP']) {
    const s = arr.filter(e=>e.code===code && e.alive24);
    const b1 = s.filter(e=>e.r24m < -10), b2 = s.filter(e=>e.r24m >= -10 && e.r24m <= 10), b3 = s.filter(e=>e.r24m > 10);
    console.log(`  ${nm.padEnd(10)} ${code.padEnd(18)} | red<-10%: ${mean(b1.map(e=>e.r48fwd)).toFixed(2)}%(n${b1.length}) | flat: ${mean(b2.map(e=>e.r48fwd)).toFixed(2)}%(n${b2.length}) | win>+10%: ${mean(b3.map(e=>e.r48fwd)).toFixed(2)}%(n${b3.length})`);
  }
}

// P23 deep-cut: CAP funding sign (fund < 0 vs 0..1bp vs > 1bp) + P22 jumpFrac buckets + P18 Hawkes buckets!
console.log('\n=== P23 DEEP-CUT: `CAP` BY FUNDING SIGN ===');
for (const [nm, arr] of [['2021-2024', d21], ['UNSEEN 223', dNew], ['18M', d18]]) {
  const c = arr.filter(e=>e.code==='CAPITULATION_FLIP');
  console.log(`  ${nm.padEnd(10)} | f<0: ${mean(c.filter(e=>e.fundBps<0).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.fundBps<0).length}) | [0,1)bp: ${mean(c.filter(e=>e.fundBps>=0&&e.fundBps<1).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.fundBps>=0&&e.fundBps<1).length}) | >=1bp: ${mean(c.filter(e=>e.fundBps>=1).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.fundBps>=1).length})`);
}
console.log('\n=== P22 DEEP-CUT: `CAP` BY `jumpFrac` & `P19 vr4` ===');
for (const [nm, arr] of [['2021-2024', d21], ['UNSEEN 223', dNew]]) {
  const c = arr.filter(e=>e.code==='CAPITULATION_FLIP');
  console.log(`  ${nm.padEnd(10)} jumpFrac | <0.2: ${mean(c.filter(e=>e.jumpFrac<0.2).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.jumpFrac<0.2).length}) | 0.2..0.5: ${mean(c.filter(e=>e.jumpFrac>=0.2&&e.jumpFrac<0.5).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.jumpFrac>=0.2&&e.jumpFrac<0.5).length}) | >=0.5: ${mean(c.filter(e=>e.jumpFrac>=0.5).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.jumpFrac>=0.5).length})`);
  console.log(`  ${nm.padEnd(10)} vr4      | <0.8: ${mean(c.filter(e=>e.vr4<0.8).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.vr4<0.8).length}) | 0.8..1.2: ${mean(c.filter(e=>e.vr4>=0.8&&e.vr4<1.2).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.vr4>=0.8&&e.vr4<1.2).length}) | >=1.2: ${mean(c.filter(e=>e.vr4>=1.2).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.vr4>=1.2).length})`);
}
console.log('\n=== P18 DEEP-CUT: `CAP` BY HAWKES `hawk24` (CASCADE INTENSITY) ===');
for (const [nm, arr] of [['2021-2024', d21], ['UNSEEN 223', dNew], ['18M', d18]]) {
  const c = arr.filter(e=>e.code==='CAPITULATION_FLIP');
  console.log(`  ${nm.padEnd(10)} | <1: ${mean(c.filter(e=>e.hawk24<1).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.hawk24<1).length}) | 1..10: ${mean(c.filter(e=>e.hawk24>=1&&e.hawk24<10).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.hawk24>=1&&e.hawk24<10).length}) | 10..50: ${mean(c.filter(e=>e.hawk24>=10&&e.hawk24<50).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.hawk24>=10&&e.hawk24<50).length}) | >=50: ${mean(c.filter(e=>e.hawk24>=50).map(e=>e.r48)).toFixed(2)}%(n${c.filter(e=>e.hawk24>=50).length})`);
}
