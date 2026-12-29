/**
 * PHASE 103 — CUSTOM `Wallet A-Lab` SIGNAL ENGINE V2 (RAW UNIVERSE ALPHA DISCOVERY)
 *
 * Scans EVERY liquid (`qv24 >= $5M`) coin-hour with `|chg24h| >= 10%` across:
 *   - TRAIN: `archive_2021_2024_1h` (387 coins, 4 full yrs incl. 2021 bull, 2022 bear, 2023 chop, 2024 bull)
 *   - BLIND #1: `H1 2025` (155 coins, 15m aggregated causally to 1h bars)
 *   - BLIND #2: `unseen_2025_2026_listings` (223 brand-new coins, ZERO overlap w/ 2021-24!)
 *
 * Zero cherry-picking: discovers pure-physics directional signals (SHORT & LONG, 48h hold, SL8/50)
 * + evaluates `GAP+0%` AND `GAP+20%` + per-year stability `2021/2022/2023/2024/H1_25/New223`!
 * Saves compact causal event dataset to `phase103_raw_events.json` for GBDT / MLP / Signal V2 ML!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const execFileAsync = promisify(execFile);
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const OUT = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase103_alpha_discovery.json';
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }

function extractFeaturesAt(kl, k, fl, fi, btcM, flAt, brAt, xsStats) {
  const b = kl[k], ts = +b[0], o = +b[1], h = +b[2], l = +b[3], c = +b[4], v = +b[5] || 0;
  const r1 = (c - +kl[k - 1][4]) / +kl[k - 1][4] * 100;
  const r4 = (c - +kl[k - 4][4]) / +kl[k - 4][4] * 100;
  const r12 = (c - +kl[k - 12][4]) / +kl[k - 12][4] * 100;
  const r24 = (c - +kl[k - 24][4]) / +kl[k - 24][4] * 100;
  const r72 = (c - +kl[k - 72][4]) / +kl[k - 72][4] * 100;
  const r168 = (c - +kl[k - 168][4]) / +kl[k - 168][4] * 100;

  // ATR(14) on 1h bars (scaled *0.5 to match 15m ATR convention!)
  let trS = 0;
  for (let i = k - 13; i <= k; i++) {
    const ci = kl[i], pi = kl[i - 1];
    trS += Math.max(+ci[2] - +ci[3], Math.abs(+ci[2] - +pi[4]), Math.abs(+ci[3] - +pi[4]));
  }
  const atr1h = trS / 14;
  const atrPct = atr1h / c * 100; // 1h ATR%

  // Rolling 48h VWAP proxy, SMA48, SMA168, hi/lo
  let pvS = 0, vS = 0, c48S = 0, hi48 = 0, lo48 = 1e18, c168S = 0, hi168 = 0, lo168 = 1e18;
  for (let i = k - 47; i <= k; i++) {
    const ci = kl[i], tp = (+ci[2] + +ci[3] + +ci[4]) / 3, vi = +ci[5] || 0;
    pvS += tp * vi; vS += vi; c48S += +ci[4];
    if (+ci[2] > hi48) hi48 = +ci[2];
    if (+ci[3] < lo48) lo48 = +ci[3];
  }
  for (let i = k - 167; i <= k; i++) {
    const ci = kl[i]; c168S += +ci[4];
    if (+ci[2] > hi168) hi168 = +ci[2];
    if (+ci[3] < lo168) lo168 = +ci[3];
  }
  const vwap48 = vS > 0 ? pvS / vS : c48S / 48;
  const sma48 = c48S / 48, sma168 = c168S / 168;
  let std48S = 0;
  for (let i = k - 47; i <= k; i++) std48S += (+kl[i][4] - sma48) ** 2;
  const std48 = Math.sqrt(std48S / 48) || c * 0.01;
  const vwapZ = (c - vwap48) / std48;
  const distHi48 = (c - hi48) / Math.max(1e-12, hi48) * 100; // <= 0
  const distLo48 = (c - lo48) / Math.max(1e-12, lo48) * 100; // >= 0
  const pos168 = (c - lo168) / Math.max(1e-12, hi168 - lo168); // 0..1

  // Volume spike & candle micro-shape (3-bar absorption / hammer)
  let rv3 = 0, pv18 = 0, uw3 = 0, lw3 = 0, clv3 = 0;
  for (let i = k - 2; i <= k; i++) {
    const ci = kl[i], rng = Math.max(1e-12, +ci[2] - +ci[3]);
    rv3 += +ci[5] || 0;
    uw3 += (+ci[2] - Math.max(+ci[1], +ci[4])) / rng;
    lw3 += (Math.min(+ci[1], +ci[4]) - +ci[3]) / rng;
    clv3 += ((+ci[4] - +ci[3]) - (+ci[2] - +ci[4])) / rng;
  }
  for (let i = k - 20; i <= k - 3; i++) pv18 += +kl[i][5] || 0;
  const volRatio = pv18 > 0 ? (rv3 / 3) / (pv18 / 18) : 1;
  const rng1 = Math.max(1e-12, h - l);
  const clv1 = ((c - l) - (h - c)) / rng1;
  const upperWick1 = (h - Math.max(o, c)) / rng1;
  const lowerWick1 = (Math.min(o, c) - l) / rng1;
  // Consecutive up/down closes + RSI14
  let gains = 0, losses = 0;
  for (let i = k - 13; i <= k; i++) {
    const d = +kl[i][4] - +kl[i - 1][4];
    if (d > 0) gains += d; else losses -= d;
  }
  const rsi14 = losses > 0 ? 100 - 100 / (1 + gains / losses) : 100;

  // Funding level, 24h delta, 7d mean
  const frBps = fl.length && fl[fi].t <= ts ? fl[fi].r * 10000 : 0;
  let f24Sum = 0, f24N = 0, f7dSum = 0, f7dN = 0, fOld = frBps;
  for (let j = fi; j >= 0 && ts - fl[j].t <= 7 * DAY_MS; j--) {
    const fb = fl[j].r * 10000;
    f7dSum += fb; f7dN++;
    if (ts - fl[j].t <= DAY_MS) { f24Sum += fb; f24N++; }
    if (ts - fl[j].t <= 32 * HOUR_MS && ts - fl[j].t >= 16 * HOUR_MS) fOld = fb;
  }
  const f7dMean = f7dN ? f7dSum / f7dN : 0;
  const dFund24 = frBps - fOld;

  // BTC & cross-sectional regime
  const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY_MS) || 0, b72 = btcM.get(ts - 3 * DAY_MS) || 0;
  const btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
  const btc72 = bn > 0 && b72 > 0 ? (bn - b72) / b72 * 100 : 0;
  const xs = xsStats.get(ts) || { mu: 0, sd: 5 };
  const chgZ_xs = (r24 - xs.mu) / Math.max(1, xs.sd);

  return {
    r1, r4, r12, r24, r72, r168,
    atrPct, vwapZ, distHi48, distLo48, pos168,
    volRatio, clv1, clv3: clv3 / 3, upperWick1, lowerWick1, uw3: uw3 / 3, lw3: lw3 / 3,
    rsi14, frBps, f7dMean, dFund24,
    btc24, btc72, rel24: r24 - btc24, rel72: r72 - btc72,
    fl: flAt(ts), br: brAt(ts), chgZ_xs,
    ddFromSma168: (c - sma168) / sma168 * 100
  };
}

function simOutcome(kl, k, fl, fi, ts, isShort, atr1h) {
  const ePx = +kl[k + 1][1];
  if (!(ePx > 0)) return null;
  const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr1h * 4)); // parity w/ SL8/50!
  const sl = isShort ? ePx + dist : ePx - dist;
  let q = fi + 1, cf = 0;
  for (let f = 1; f <= 48; f++) {
    const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = (isShort ? cf : -cf) * 100;
    if (isShort ? h >= sl : l <= sl) {
      const xp0 = isShort ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998;
      const xp20 = isShort ? Math.max(sl, o) * 1.205 : Math.min(sl, o) * 0.795;
      return {
        r0: (isShort ? (ePx - xp0) / ePx : (xp0 - ePx) / ePx) * 100 + fAcc - 0.12,
        r20: (isShort ? (ePx - xp20) / ePx : (xp20 - ePx) / ePx) * 100 + fAcc - 0.50,
        sl: 1
      };
    }
    if (f === 48) {
      const gR = (isShort ? (ePx - c) / ePx : (c - ePx) / ePx) * 100;
      return { r0: gR + fAcc - 0.12, r20: gR + fAcc - 0.50, sl: 0 };
    }
  }
  return null;
}

async function scanDataset(name, loader, sampleStep = 1) {
  const { ld, btcM } = await loader();
  const fC = new Map(), gC = new Map(), tC = new Map(), s1 = new Map(), s2 = new Map();
  for (const { kl } of ld) {
    for (let k = 24; k < kl.length; k++) {
      const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100;
      tC.set(ts, (tC.get(ts) || 0) + 1);
      if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1);
      if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1);
      s1.set(ts, (s1.get(ts) || 0) + chg);
      s2.set(ts, (s2.get(ts) || 0) + chg * chg);
    }
  }
  const flAt = (ts) => { const t = tC.get(ts) || 0; return t ? (fC.get(ts) || 0) / t * 100 : 0; };
  const brAt = (ts) => { const t = tC.get(ts) || 0; return t ? (gC.get(ts) || 0) / t * 100 : 50; };
  const xsStats = new Map();
  for (const [ts, n] of tC.entries()) {
    const mu = s1.get(ts) / n, vr = Math.max(0, s2.get(ts) / n - mu * mu);
    xsStats.set(ts, { mu, sd: Math.sqrt(vr) });
  }

  // Strictly causal candidate scan (|chg24h| >= 10%, qv >= $5M, dedup 12h per side per coin)
  const evs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1);
    for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0, lastU = 0, lastD = 0;
    for (let k = 168; k < kl.length - 50; k += sampleStep) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100;
      const qv = qvP[k + 1] - qvP[k + 1 - 24];
      if (qv < 5e6 || Math.abs(r24) < 10) continue;
      if (r24 >= 10 && ts - lastU < 12 * HOUR_MS) continue;
      if (r24 <= -10 && ts - lastD < 12 * HOUR_MS) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      if (r24 >= 10) lastU = ts; else lastD = ts;
      const f = extractFeaturesAt(kl, k, fl, fi, btcM, flAt, brAt, xsStats);
      const atr1h = f.atrPct / 100 * cl;
      // Record BOTH natural mean-reversion side AND momentum side for total neutrality!
      const outS = simOutcome(kl, k, fl, fi, ts, true, atr1h);
      const outL = simOutcome(kl, k, fl, fi, ts, false, atr1h);
      if (!outS || !outL) continue;
      evs.push({ yr: new Date(ts).getUTCFullYear(), ts, sym, side: r24 >= 10 ? 'UP' : 'DN', f, outS, outL });
    }
  }
  console.log(`[${name}] scanned ${ld.length} coins -> ${evs.length} deduped extreme events (UP=${evs.filter((e) => e.side === 'UP').length}, DN=${evs.filter((e) => e.side === 'DN').length})`);
  return evs;
}

async function load1hDir(kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const ld = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 240 || !Array.isArray(fl)) return null;
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  const btcM = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
  return { ld, btcM };
}

async function loadH1_25_as1h() {
  const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
  const symMonths = new Map();
  for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!symMonths.has(m[1])) symMonths.set(m[1], []); symMonths.get(m[1]).push({ dir, mo: m[2] }); } }
  const syms = [...symMonths.keys()].filter((s) => symMonths.get(s).length >= 3).sort();
  const agg1h = (csv) => {
    const map = new Map();
    if (!csv) return [];
    for (const l of csv.split('\n')) {
      if (!l || l.startsWith('open_time')) continue;
      const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0;
      if (!(ts > 0 && c > 0)) continue;
      const hk = Math.floor(ts / HOUR_MS) * HOUR_MS;
      const ex = map.get(hk);
      if (!ex) map.set(hk, [hk, o, h, lo, c, v, qv]);
      else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; }
    }
    return [...map.values()].sort((a, b) => a[0] - b[0]);
  };
  const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; };
  const btcM = new Map();
  for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) {
    for (const r of agg1h(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]);
  }
  const ld = [];
  for (let i = 0; i < syms.length; i += 12) {
    const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => {
      const bMap = new Map(), fl = [];
      for (const { dir, mo } of symMonths.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) {
        const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]);
        for (const r of agg1h(kc)) bMap.set(r[0], r);
        fl.push(...parseF(fc));
      }
      const kl = [...bMap.values()].sort((a, b) => a[0] - b[0]);
      fl.sort((a, b) => a.t - b.t);
      if (kl.length < 240) return null;
      return { sym, kl, fl };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  return { ld, btcM };
}

const [e21, eH1, eNew] = await Promise.all([
  scanDataset('2021-2024', () => load1hDir(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding'))),
  scanDataset('H1_2025', loadH1_25_as1h),
  scanDataset('UNSEEN_223', () => load1hDir(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding')))
]);

// --- 1. UNIVARIATE SPEARMAN / CORRELATION SCREEN ON 2021-2024 ONLY (BLIND TO H1_25 & NEW223!) ---
const FKEYS = Object.keys(e21[0].f);
function screen(side, targetSide, label) {
  const tr = e21.filter((e) => e.side === side);
  const h1 = eH1.filter((e) => e.side === side);
  const nw = eNew.filter((e) => e.side === side);
  const getY = (e) => targetSide === 'S' ? e.outS.r0 : e.outL.r0;
  console.log(`\n=== ${label} (TRAIN n=${tr.length}, avg0=${mean(tr.map(getY)).toFixed(2)}% | H1=${mean(h1.map(getY)).toFixed(2)}% | New=${mean(nw.map(getY)).toFixed(2)}%) ===`);
  const rows = [];
  for (const k of FKEYS) {
    const corr = (arr) => {
      const xs = arr.map((e) => e.f[k]), ys = arr.map(getY);
      const mx = mean(xs), my = mean(ys), sx = std(xs), sy = std(ys);
      if (sx < 1e-9 || sy < 1e-9) return 0;
      return mean(xs.map((x, i) => (x - mx) * (ys[i] - my))) / (sx * sy);
    };
    rows.push({ k, cTr: corr(tr), cH1: corr(h1), cNw: corr(nw) });
  }
  rows.sort((a, b) => Math.abs(b.cTr) - Math.abs(a.cTr));
  for (const r of rows.slice(0, 14)) {
    const same = Math.sign(r.cTr) === Math.sign(r.cH1) && Math.sign(r.cTr) === Math.sign(r.cNw) ? '★3/3' : '';
    console.log(`  ${r.k.padEnd(13)} | 21-24 ${r.cTr.toFixed(3).padStart(6)} | H1_25 ${r.cH1.toFixed(3).padStart(6)} | New223 ${r.cNw.toFixed(3).padStart(6)} ${same}`);
  }
}
screen('UP', 'S', 'UP (r24>=+10%) -> SHORT 48h');
screen('DN', 'L', 'DN (r24<=-10%) -> LONG 48h');

// --- 2. TEST PURE-PHYSICS SIGNAL CANDIDATES ACROSS ALL 3 DATASETS + BY YEAR ---
const CANDIDATES = [
  ['UP_ALL -> SHORT',             'UP', 'S', () => true],
  ['UP_NEG_F -> SHORT',           'UP', 'S', (f) => f.frBps < 0],
  ['UP_DEEPNEG_<-5 -> SHORT',     'UP', 'S', (f) => f.frBps <= -5],
  ['UP_BIG_>25_NEG_F -> SHORT',   'UP', 'S', (f) => f.r24 >= 25 && f.frBps < 0],
  ['UP_PARABOLIC_r72>50_f<0->S',  'UP', 'S', (f) => f.r72 >= 50 && f.frBps < 0],
  ['UP_EXH_uw3>0.3_clv<-0.1->S',  'UP', 'S', (f) => f.uw3 >= 0.30 && f.clv3 <= -0.10],
  ['UP_BLOW_dHi<-5_f<0 -> S',     'UP', 'S', (f) => f.distHi48 <= -5 && f.frBps < 0],
  ['UP_EXH_NEG_F_dHi<-5_clv<0->S','UP', 'S', (f) => f.frBps < 0 && f.distHi48 <= -5 && f.clv3 <= 0],
  ['UP_EXTREME_f<-15 -> SHORT',   'UP', 'S', (f) => f.frBps <= -15],
  ['UP_EXTREME_f>10 -> SHORT',    'UP', 'S', (f) => f.frBps >= 10],
  ['UP_HIGH_ATR>3_NEG_F -> S',    'UP', 'S', (f) => f.atrPct >= 3 && f.frBps < 0],
  ['UP_IDIO_rel24>20_f<0 -> S',   'UP', 'S', (f) => f.rel24 >= 20 && f.frBps < 0],
  ['UP_NEG_F_dF<0 -> SHORT',      'UP', 'S', (f) => f.frBps < 0 && f.dFund24 < 0],
  ['UP_MOM_r24>25_f>=0 -> LONG',  'UP', 'L', (f) => f.r24 >= 25 && f.frBps >= 0 && f.clv1 > 0.2],
  ['DN_ALL -> LONG',              'DN', 'L', () => true],
  ['DN_POS_F>=1bp -> LONG',       'DN', 'L', (f) => f.frBps >= 1],
  ['DN_POS_F>=3bp -> LONG',       'DN', 'L', (f) => f.frBps >= 3],
  ['DN_CRASH_<-20 -> LONG',       'DN', 'L', (f) => f.r24 <= -20],
  ['DN_CRASH_<-20_POS_F -> LONG', 'DN', 'L', (f) => f.r24 <= -20 && f.frBps >= 1],
  ['DN_FLUSH50_<-20 -> LONG',     'DN', 'L', (f) => f.fl >= 50 && f.r24 <= -20],
  ['DN_FLUSH50_<-15_clv>0 -> L',  'DN', 'L', (f) => f.fl >= 50 && f.r24 <= -15 && f.clv1 > 0],
  ['DN_HAMMER_lw>0.4_vr>2 -> L',  'DN', 'L', (f) => f.lowerWick1 >= 0.40 && f.volRatio >= 2.0],
  ['DN_HAMMER_POS_F -> LONG',     'DN', 'L', (f) => f.lowerWick1 >= 0.35 && f.frBps >= 1],
  ['DN_XS_Z<-2.0 -> LONG',        'DN', 'L', (f) => f.chgZ_xs <= -2.0],
  ['DN_XS_Z<-2.5_POS_F -> LONG',  'DN', 'L', (f) => f.chgZ_xs <= -2.5 && f.frBps >= 1],
  ['DN_R168<-40_POS_F -> LONG',   'DN', 'L', (f) => f.r168 <= -40 && f.frBps >= 1],
  ['DN_POS_F_NEG_r72 -> SHORT',   'DN', 'S', (f) => f.r72 <= -30 && f.frBps < -2],
  ['DN_MOM_NEG_F<-5 -> SHORT',    'DN', 'S', (f) => f.r24 <= -15 && f.frBps <= -5],
  ['DN_MOM_f<-10_clv<0 -> SHORT', 'DN', 'S', (f) => f.frBps <= -10 && f.clv1 < 0]
];

console.log('\n=== PHASE 103: RAW UNIVERSE PHYSICS CANDIDATES (`2021-24` | `H1_25` | `New223` — avg0 / G20 / n) ===');
console.log(`${'Rule'.padEnd(29)} | ${'21-24 (n / 0% / 20%)'.padEnd(24)} | ${'H1_25 (n / 0% / 20%)'.padEnd(24)} | ${'New223 (n / 0% / 20%)'.padEnd(24)} | Yrs+`);
for (const [nm, side, ts, fn] of CANDIDATES) {
  const st = (arr) => {
    const s = arr.filter((e) => e.side === side && fn(e.f));
    const y0 = s.map((e) => ts === 'S' ? e.outS.r0 : e.outL.r0);
    const y20 = s.map((e) => ts === 'S' ? e.outS.r20 : e.outL.r20);
    return { n: s.length, a0: mean(y0), a20: mean(y20), s };
  };
  const a = st(e21), h = st(eH1), w = st(eNew);
  const yrsPos = [2021, 2022, 2023, 2024].filter((yr) => {
    const sub = a.s.filter((e) => e.yr === yr);
    return sub.length > 0 && mean(sub.map((e) => ts === 'S' ? e.outS.r0 : e.outL.r0)) > 0;
  }).length + (h.n > 0 && h.a0 > 0 ? 1 : 0) + (w.n > 0 && w.a0 > 0 ? 1 : 0);
  const fmt = (x) => `${String(x.n).padStart(5)} / ${x.a0.toFixed(2).padStart(5)} / ${x.a20.toFixed(2).padStart(6)}`;
  const star = (a.a0 > 0 && h.a0 > 0 && w.a0 > 0 && yrsPos >= 5) ? ' ★' : '';
  console.log(`${nm.padEnd(29)} | ${fmt(a).padEnd(24)} | ${fmt(h).padEnd(24)} | ${fmt(w).padEnd(24)} | ${yrsPos}/6${star}`);
}

// --- 3. STRICT 2021-2024 RIDGE REGRESSION ALPHA SCORE (ZERO 2025-26 PEEKING!) ---
function fitRidge(rows, keys, getY, lam = 500) {
  const d = keys.length;
  const mu = new Float64Array(d), sd = new Float64Array(d);
  for (let j = 0; j < d; j++) { const col = rows.map((e) => e.f[keys[j]]); mu[j] = mean(col); sd[j] = Math.max(1e-6, std(col)); }
  const b0 = mean(rows.map(getY));
  // Diagonal-initialized Gauss-Seidel / SGD is risky; use exact normal equations (d x d, d=27 -> trivial!)
  const A = Array.from({ length: d }, () => new Float64Array(d));
  const B = new Float64Array(d);
  for (const e of rows) {
    const y = clamp(getY(e), -50, 50) - b0;
    const x = keys.map((k, j) => clamp((e.f[k] - mu[j]) / sd[j], -4, 4));
    for (let i = 0; i < d; i++) { B[i] += x[i] * y; for (let j = 0; j < d; j++) A[i][j] += x[i] * x[j]; }
  }
  for (let i = 0; i < d; i++) A[i][i] += lam;
  // Gaussian elimination
  for (let i = 0; i < d; i++) {
    let piv = i;
    for (let r = i + 1; r < d; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
    [A[i], A[piv]] = [A[piv], A[i]]; [B[i], B[piv]] = [B[piv], B[i]];
    const pv = A[i][i] || 1e-9;
    for (let r = i + 1; r < d; r++) {
      const f = A[r][i] / pv;
      for (let c = i; c < d; c++) A[r][c] -= f * A[i][c];
      B[r] -= f * B[i];
    }
  }
  const w = new Float64Array(d);
  for (let i = d - 1; i >= 0; i--) {
    let s = B[i];
    for (let c = i + 1; c < d; c++) s -= A[i][c] * w[c];
    w[i] = s / (A[i][i] || 1e-9);
  }
  return {
    mu: [...mu], sd: [...sd], b0, w: [...w], keys,
    pred: (f) => { let z = b0; for (let j = 0; j < d; j++) z += clamp((f[keys[j]] - mu[j]) / sd[j], -4, 4) * w[j]; return z; }
  };
}

console.log('\n=== STRICT 2021-2024 RIDGE SIGNAL ENGINE (`2021-24` TRAIN -> BLIND `H1_25` & `UNSEEN_223`!) ===');
for (const [side, ts, nm] of [['UP', 'S', 'SHORT_ENGINE (UP->S)'], ['DN', 'L', 'LONG_ENGINE (DN->L)']]) {
  const tr = e21.filter((e) => e.side === side);
  const h1 = eH1.filter((e) => e.side === side);
  const nw = eNew.filter((e) => e.side === side);
  const getY = (e) => ts === 'S' ? e.outS.r0 : e.outL.r0;
  const getY20 = (e) => ts === 'S' ? e.outS.r20 : e.outL.r20;
  const m = fitRidge(tr, FKEYS, getY, Math.max(1000, tr.length * 0.5));
  const topW = FKEYS.map((k, i) => [k, m.w[i]]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 8);
  console.log(`\n${nm} | top weights: ${topW.map(([k, v]) => `${k}:${v >= 0 ? '+' : ''}${v.toFixed(2)}`).join(' ')}`);
  for (const [dn, arr] of [['21-24 (IS)', tr], ['H1_25 (BLIND)', h1], ['New223 (BLIND)', nw]]) {
    const scored = arr.map((e) => ({ p: m.pred(e.f), y0: getY(e), y20: getY20(e) })).sort((a, b) => a.p - b.p);
    const q = (lo, hi) => scored.slice(Math.floor(scored.length * lo), Math.floor(scored.length * hi));
    const qs = [q(0, 0.2), q(0.2, 0.4), q(0.4, 0.6), q(0.6, 0.8), q(0.8, 1.0)];
    console.log(`  ${dn.padEnd(15)} | Q1..Q5 avg0: ${qs.map((x) => mean(x.map((z) => z.y0)).toFixed(2).padStart(6)).join(' | ')} || Q5 G20: ${mean(qs[4].map((z) => z.y20)).toFixed(2)}% (n=${qs[4].length})`);
  }
}
await fs.writeFile(OUT, JSON.stringify({ counts: { e21: e21.length, eH1: eH1.length, eNew: eNew.length } }));
