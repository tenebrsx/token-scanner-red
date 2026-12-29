/**
 * PHASE 104 — CUSTOM `Wallet A-Lab` SIGNAL ENGINE V2 + NONLINEAR GBDT ALPHA
 *
 * Tests 3 huge discoveries from phase103 (ALL trained strictly on 2021-2024, BLIND on H1_25 & UNSEEN_223):
 *   1. `SYS_CRASH` (`DN_FLUSH50_<-20`): exact surface (`fl × r24 × r4 × clv × frBps × xsZ × hold`) + YEAR-BY-YEAR incl. 2022!
 *   2. `FLIP_SHORT_V2`: relax `stateMachine.js` non-load-bearing gates while keeping `CHoCH + CVD + fund<0` physics!
 *   3. `NONLINEAR GBDT` (depth-2 boosted trees, L2-reg, trained 100% on 2021-24 raw DN=37k / UP=46k) -> BLIND H1_25 & New223!
 *   4. Portfolio sim (`<=1.0x`, 10s×10% & 20s×5%) comparing OLD `Wallet A-Lab` vs `SIGNAL_ENGINE_V2` across 2021-24/H1_25/New223!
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
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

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
    const map = new Map(); if (!csv) return [];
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
      const kl = [...bMap.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t);
      return kl.length >= 240 ? { sym, kl, fl } : null;
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  return { ld, btcM };
}

function buildContext(ld) {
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
  const xsAt = (ts) => { const n = tC.get(ts) || 0; if (!n) return { mu: 0, sd: 5 }; const mu = s1.get(ts) / n; return { mu, sd: Math.sqrt(Math.max(0, s2.get(ts) / n - mu * mu)) }; };
  return { flAt, brAt, xsAt };
}

function simHold(kl, k, fl, fi, ts, isShort, atr1h, holdH = 48, slMult = 4, slCap = 0.50, tpPct = 0) {
  const ePx = +kl[k + 1][1]; if (!(ePx > 0)) return null;
  const dist = Math.min(ePx * slCap, Math.max(ePx * 0.02, atr1h * slMult)), sl = isShort ? ePx + dist : ePx - dist;
  const tp = tpPct > 0 ? (isShort ? ePx * (1 - tpPct / 100) : ePx * (1 + tpPct / 100)) : 0;
  let q = fi + 1, cf = 0;
  for (let f = 1; f <= holdH; f++) {
    if (k + f >= kl.length) break;
    const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    const fAcc = (isShort ? cf : -cf) * 100;
    if (isShort ? h >= sl : l <= sl) {
      const xp0 = isShort ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998;
      const xp20 = isShort ? Math.max(sl, o) * 1.205 : Math.min(sl, o) * 0.795;
      return { r0: (isShort ? (ePx - xp0) / ePx : (xp0 - ePx) / ePx) * 100 + fAcc - 0.12, r20: (isShort ? (ePx - xp20) / ePx : (xp20 - ePx) / ePx) * 100 + fAcc - 0.50, sl: 1, exTs: bts };
    }
    if (tp > 0 && (isShort ? l <= tp : h >= tp)) {
      return { r0: tpPct + fAcc - 0.09, r20: tpPct + fAcc - 0.45, sl: 0, exTs: bts };
    }
    if (f === holdH) {
      const gR = (isShort ? (ePx - c) / ePx : (c - ePx) / ePx) * 100;
      return { r0: gR + fAcc - 0.12, r20: gR + fAcc - 0.50, sl: 0, exTs: bts };
    }
  }
  return null;
}

function scanAll(ld, btcM) {
  const { flAt, brAt, xsAt } = buildContext(ld);
  const sysCrash = [], fsEvents = [], dnRaw = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1);
    for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0, lastSC = 0, lastFS = 0, lastDN = 0;
    for (let k = 168; k < kl.length - 98; k++) {
      const b = kl[k], ts = +b[0], o = +b[1], h = +b[2], l = +b[3], c = +b[4];
      const qv = qvP[k + 1] - qvP[k + 1 - 24]; if (qv < 5e6) continue;
      const r24 = (c - +kl[k - 24][4]) / +kl[k - 24][4] * 100;
      if (Math.abs(r24) < 8) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const frBps = fr * 10000;
      const flNow = flAt(ts), brNow = brAt(ts), xs = xsAt(ts);
      const r1 = (c - +kl[k - 1][4]) / +kl[k - 1][4] * 100;
      const r4 = (c - +kl[k - 4][4]) / +kl[k - 4][4] * 100;
      const r12 = (c - +kl[k - 12][4]) / +kl[k - 12][4] * 100;
      const r72 = (c - +kl[k - 72][4]) / +kl[k - 72][4] * 100;
      const r168 = (c - +kl[k - 168][4]) / +kl[k - 168][4] * 100;
      let trS = 0; for (let i = k - 13; i <= k; i++) trS += Math.max(+kl[i][2] - +kl[i][3], Math.abs(+kl[i][2] - +kl[i - 1][4]), Math.abs(+kl[i][3] - +kl[i - 1][4]));
      const atr1h = trS / 14, atrPct = atr1h / c * 100;
      const rng = Math.max(1e-12, h - l), clv1 = ((c - l) - (h - c)) / rng, lw1 = (Math.min(o, c) - l) / rng;
      let rv3 = 0, pv18 = 0; for (let i = k - 2; i <= k; i++) rv3 += +kl[i][5] || 0; for (let i = k - 20; i <= k - 3; i++) pv18 += +kl[i][5] || 0;
      const volR = pv18 > 0 ? (rv3 / 3) / (pv18 / 18) : 1;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY_MS) || 0;
      const btc24 = bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0;
      const xsZ = (r24 - xs.mu) / Math.max(1, xs.sd);
      let hi48 = 0, lo48 = 1e18; for (let i = k - 47; i <= k; i++) { if (+kl[i][2] > hi48) hi48 = +kl[i][2]; if (+kl[i][3] < lo48) lo48 = +kl[i][3]; }
      const distHi48 = (c - hi48) / hi48 * 100, distLo48 = (c - lo48) / lo48 * 100;
      const pos48 = (c - lo48) / Math.max(1e-12, hi48 - lo48);

      // A. Collect DN raw events (<= -10%) for GBDT & SYS_CRASH surface
      if (r24 <= -10 && ts - lastDN >= 12 * HOUR_MS) {
        lastDN = ts;
        const o48 = simHold(kl, k, fl, fi, ts, false, atr1h, 48, 4, 0.50, 100);
        if (o48) dnRaw.push({ yr: new Date(ts).getUTCFullYear(), ts, sym, r1, r4, r12, r24, r72, r168, atrPct, clv1, lw1, volR, frBps, btc24, rel24: r24 - btc24, flNow, brNow, xsZ, distHi48, distLo48, pos48, o48 });
      }
      // B. Dense SYS_CRASH (fl>=30 & r24<=-14, 12h dedup per coin) w/ 24/48/72/96h outcomes
      if (flNow >= 30 && r24 <= -14 && ts - lastSC >= 12 * HOUR_MS) {
        lastSC = ts;
        const o24 = simHold(kl, k, fl, fi, ts, false, atr1h, 24, 4, 0.50, 100);
        const o48 = simHold(kl, k, fl, fi, ts, false, atr1h, 48, 4, 0.50, 100);
        const o72 = simHold(kl, k, fl, fi, ts, false, atr1h, 72, 4, 0.50, 100);
        const o96 = simHold(kl, k, fl, fi, ts, false, atr1h, 96, 4, 0.50, 100);
        if (o48 && o72 && o96 && o24) sysCrash.push({ yr: new Date(ts).getUTCFullYear(), ts, sym, r1, r4, r12, r24, r72, atrPct, clv1, lw1, volR, frBps, flNow, brNow, xsZ, distHi48, pos48, o24, o48, o72, o96 });
      }
      // C. Relaxed FS_V2 structural crack check (price up >= 10% OR pump, CVD proxy <= -2, fund < 0)
      if (r24 >= 10 && fr < 0 && ts - lastFS >= 12 * HOUR_MS) {
        const slc = []; for (let j = k - 48; j <= k; j++) { const x = kl[j]; slc.push({ time: +x[0], open: +x[1], high: +x[2], low: +x[3], close: +x[4], volume: +x[5] || 0 }); }
        const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
        if (cvd <= -2) {
          const ev = evaluateToken({ symbol: sym, exchange: 'BT', price: c, change24hPct: r24, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: false, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: false, hasOnChainData: false, btcRelativeStrengthPct: r24 - btc24, pumpAgeLegs: r24 > 55 ? 3 : r24 > 25 ? 2 : 1 });
          const hasChoch = ev.triggeredRules.some((t) => t.includes('CHoCH'));
          const o48 = simHold(kl, k, fl, fi, ts, true, atr1h, 48, 4, 0.50, 0);
          if (o48 && (hasChoch || ev.state?.code === 'FLIP_SHORT' || (cvd <= -6 && r24 >= 15))) {
            lastFS = ts;
            fsEvents.push({ yr: new Date(ts).getUTCFullYear(), ts, sym, code: ev.state?.code, hasChoch, cvd, shortScore: ev.layerScores?.derivatives ? ev.convictionScore : 0, r24, r4, atrPct, frBps, flNow, brNow, clv1, distHi48, o48 });
          }
        }
      }
    }
  }
  return { sysCrash: sysCrash.sort((a, b) => a.ts - b.ts), fsEvents: fsEvents.sort((a, b) => a.ts - b.ts), dnRaw: dnRaw.sort((a, b) => a.ts - b.ts) };
}

const [d21, dH1, dNw] = await Promise.all([
  load1hDir(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')).then(({ ld, btcM }) => scanAll(ld, btcM)),
  loadH1_25_as1h().then(({ ld, btcM }) => scanAll(ld, btcM)),
  load1hDir(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding')).then(({ ld, btcM }) => scanAll(ld, btcM))
]);

console.log(`=== COUNTS: SYS_CRASH=${d21.sysCrash.length}/${dH1.sysCrash.length}/${dNw.sysCrash.length} | FS_V2=${d21.fsEvents.length}/${dH1.fsEvents.length}/${dNw.fsEvents.length} | DN_RAW=${d21.dnRaw.length}/${dH1.dnRaw.length}/${dNw.dnRaw.length} ===`);

// --- 1. SYS_CRASH SURFACE (`2021-24` | `H1_25` | `New223` + YEAR-BY-YEAR!) ---
console.log('\n=== 1. SYS_CRASH PURE-PHYSICS SURFACE (NO stateMachine WAIT! — n / avg0 / G20 / SL%) ===');
for (const [nm, fn, hKey] of [
  ['fl>=30, r24<=-14 (48h)',           (e) => e.flNow >= 30 && e.r24 <= -14, 'o48'],
  ['fl>=40, r24<=-18 (48h)',           (e) => e.flNow >= 40 && e.r24 <= -18, 'o48'],
  ['fl>=50, r24<=-18 (48h)',           (e) => e.flNow >= 50 && e.r24 <= -18, 'o48'],
  ['fl>=50, r24<=-20 (24h)',           (e) => e.flNow >= 50 && e.r24 <= -20, 'o24'],
  ['fl>=50, r24<=-20 (48h)',           (e) => e.flNow >= 50 && e.r24 <= -20, 'o48'],
  ['fl>=50, r24<=-20 (72h)',           (e) => e.flNow >= 50 && e.r24 <= -20, 'o72'],
  ['fl>=50, r24<=-20 (96h)',           (e) => e.flNow >= 50 && e.r24 <= -20, 'o96'],
  ['fl>=50, r24<=-22 (48h)',           (e) => e.flNow >= 50 && e.r24 <= -22, 'o48'],
  ['fl>=50, r24<=-25 (48h)',           (e) => e.flNow >= 50 && e.r24 <= -25, 'o48'],
  ['fl>=60, r24<=-20 (48h)',           (e) => e.flNow >= 60 && e.r24 <= -20, 'o48'],
  ['fl>=70, r24<=-20 (48h)',           (e) => e.flNow >= 70 && e.r24 <= -20, 'o48'],
  ['fl>=50, r24<=-20, br<25 (48h)',    (e) => e.flNow >= 50 && e.r24 <= -20 && e.brNow < 25, 'o48'],
  ['fl>=50, r24<=-20, r4<=-5 (48h)',   (e) => e.flNow >= 50 && e.r24 <= -20 && e.r4 <= -5, 'o48'],
  ['fl>=50, r24<=-20, xsZ>-1.5 (48h)', (e) => e.flNow >= 50 && e.r24 <= -20 && e.xsZ > -1.5, 'o48'],
  ['fl>=50, r24<=-20, fr>=0 (48h)',    (e) => e.flNow >= 50 && e.r24 <= -20 && e.frBps >= 0, 'o48'],
  ['fl>=50, r24<=-20, clv>0 (48h)',    (e) => e.flNow >= 50 && e.r24 <= -20 && e.clv1 > 0, 'o48'],
  ['fl>=50, r24<=-20, atr>=2.5 (48h)', (e) => e.flNow >= 50 && e.r24 <= -20 && e.atrPct >= 2.5, 'o48'],
  ['fl>=50, r24<=-20, atr>=2.5 (72h)', (e) => e.flNow >= 50 && e.r24 <= -20 && e.atrPct >= 2.5, 'o72']
]) {
  const fmt = (arr) => {
    const s = arr.filter(fn); if (!s.length) return '    0 /    - /     - /  -';
    return `${String(s.length).padStart(5)} / ${mean(s.map((x) => x[hKey].r0)).toFixed(2).padStart(5)} / ${mean(s.map((x) => x[hKey].r20)).toFixed(2).padStart(5)} / ${(mean(s.map((x) => x[hKey].sl)) * 100).toFixed(0).padStart(2)}%`;
  };
  const yStr = [2021, 2022, 2023, 2024].map((yr) => {
    const s = d21.sysCrash.filter((e) => e.yr === yr && fn(e));
    return `${String(yr).slice(2)}:${s.length ? mean(s.map((x) => x[hKey].r0)).toFixed(1) : '-'}`;
  }).join(' ');
  console.log(`${nm.padEnd(35)} | ${fmt(d21.sysCrash)} | ${fmt(dH1.sysCrash)} | ${fmt(dNw.sysCrash)} | ${yStr}`);
}

// --- 2. FS_V2 RELAXED GATE SWEEP ---
console.log('\n=== 2. FLIP_SHORT_V2 GATE SWEEP (KEEPING `CHoCH + CVD + fund<0`!) ===');
for (const [nm, fn] of [
  ['STRICT FLIP_SHORT (current)',        (e) => e.code === 'FLIP_SHORT'],
  ['CHoCH + cvd<=-6 + r24>=15 (any sc)', (e) => e.hasChoch && e.cvd <= -6 && e.r24 >= 15],
  ['CHoCH + cvd<=-6 + r24>=12',          (e) => e.hasChoch && e.cvd <= -6 && e.r24 >= 12],
  ['CHoCH + cvd<=-4 + r24>=15',          (e) => e.hasChoch && e.cvd <= -4 && e.r24 >= 15],
  ['CHoCH + cvd<=-4 + r24>=12',          (e) => e.hasChoch && e.cvd <= -4 && e.r24 >= 12],
  ['CHoCH + cvd<=-6 + r24>=20',          (e) => e.hasChoch && e.cvd <= -6 && e.r24 >= 20],
  ['CHoCH + cvd<=-6 + fl<50',            (e) => e.hasChoch && e.cvd <= -6 && e.r24 >= 15 && e.flNow < 50],
  ['NO-CHoCH cvd<=-6 + r24>=15',         (e) => !e.hasChoch && e.cvd <= -6 && e.r24 >= 15]
]) {
  const fmt = (arr) => {
    const s = arr.filter(fn); if (!s.length) return '    0 /    - /     -';
    return `${String(s.length).padStart(5)} / ${mean(s.map((x) => x.o48.r0)).toFixed(2).padStart(5)} / ${mean(s.map((x) => x.o48.r20)).toFixed(2).padStart(5)}`;
  };
  console.log(`${nm.padEnd(36)} | ${fmt(d21.fsEvents)} | ${fmt(dH1.fsEvents)} | ${fmt(dNw.fsEvents)}`);
}

// --- 3. NONLINEAR DEPTH-2 GBDT ON RAW `DN` (37,330 TRAIN ROWS -> BLIND H1_25 & New223!) ---
const DKEYS = ['r1', 'r4', 'r12', 'r24', 'r72', 'r168', 'atrPct', 'clv1', 'lw1', 'volR', 'frBps', 'btc24', 'rel24', 'flNow', 'brNow', 'xsZ', 'distHi48', 'distLo48', 'pos48'];
function fitDepth2GBDT(rows, nTrees = 45, lr = 0.08, minLeaf = 250, lam = 400) {
  const b0 = mean(rows.map((r) => clamp(r.o48.r0, -45, 45)));
  const pred = new Float64Array(rows.length).fill(b0);
  // Precompute quantile candidate thresholds (9 splits per feature)
  const thrs = DKEYS.map((k) => {
    const vals = rows.map((r) => r[k]).sort((a, b) => a - b);
    return [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((p) => vals[Math.floor(vals.length * p)]);
  });
  function bestSplit(idxs, res) {
    let bestGain = 0, bestF = -1, bestT = 0;
    let totG = 0; for (const i of idxs) totG += res[i];
    const baseScore = (totG * totG) / (idxs.length + lam);
    for (let f = 0; f < DKEYS.length; f++) {
      const k = DKEYS[f];
      for (const thr of thrs[f]) {
        let gL = 0, nL = 0;
        for (const i of idxs) if (rows[i][k] <= thr) { gL += res[i]; nL++; }
        const nR = idxs.length - nL;
        if (nL < minLeaf || nR < minLeaf) continue;
        const gR = totG - gL;
        const gain = (gL * gL) / (nL + lam) + (gR * gR) / (nR + lam) - baseScore;
        if (gain > bestGain) { bestGain = gain; bestF = f; bestT = thr; }
      }
    }
    return bestF >= 0 ? { f: bestF, thr: bestT, gain: bestGain } : null;
  }
  const allIdx = Array.from({ length: rows.length }, (_, i) => i);
  const trees = [];
  for (let t = 0; t < nTrees; t++) {
    const res = new Float64Array(rows.length);
    for (let i = 0; i < rows.length; i++) res[i] = clamp(rows[i].o48.r0, -45, 45) - pred[i];
    const root = bestSplit(allIdx, res);
    if (!root) break;
    const L = [], R = [];
    for (const i of allIdx) (rows[i][DKEYS[root.f]] <= root.thr ? L : R).push(i);
    const spL = bestSplit(L, res), spR = bestSplit(R, res);
    const leafVal = (arr) => { let g = 0; for (const i of arr) g += res[i]; return g / (arr.length + lam); };
    const mkSub = (arr, sp) => {
      if (!sp) return { v: leafVal(arr) };
      const a = [], b = []; for (const i of arr) (rows[i][DKEYS[sp.f]] <= sp.thr ? a : b).push(i);
      return { f: sp.f, thr: sp.thr, lv: leafVal(a), rv: leafVal(b) };
    };
    const tree = { f: root.f, thr: root.thr, L: mkSub(L, spL), R: mkSub(R, spR) };
    trees.push(tree);
    for (let i = 0; i < rows.length; i++) {
      const sub = rows[i][DKEYS[root.f]] <= root.thr ? tree.L : tree.R;
      pred[i] += lr * (sub.f === undefined ? sub.v : (rows[i][DKEYS[sub.f]] <= sub.thr ? sub.lv : sub.rv));
    }
  }
  return {
    b0, lr, trees,
    predict: (r) => {
      let s = b0;
      for (const tr of trees) {
        const sub = r[DKEYS[tr.f]] <= tr.thr ? tr.L : tr.R;
        s += lr * (sub.f === undefined ? sub.v : (r[DKEYS[sub.f]] <= sub.thr ? sub.lv : sub.rv));
      }
      return s;
    }
  };
}

console.log('\n=== 3. NONLINEAR DEPTH-2 GBDT ON RAW `DN` (TRAIN 2021-24 ONLY -> BLIND H1_25 & New223!) ===');
const gbdt = fitDepth2GBDT(d21.dnRaw, 45, 0.08, 250, 500);
const fImp = new Array(DKEYS.length).fill(0);
for (const tr of gbdt.trees) { fImp[tr.f] += 2; if (tr.L.f !== undefined) fImp[tr.L.f]++; if (tr.R.f !== undefined) fImp[tr.R.f]++; }
console.log('Top GBDT split features:', DKEYS.map((k, i) => [k, fImp[i]]).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `${k}:${v}`).join(' '));
for (const [nm, arr] of [['21-24 (IS)', d21.dnRaw], ['H1_25 (BLIND)', dH1.dnRaw], ['New223 (BLIND)', dNw.dnRaw]]) {
  const sc = arr.map((r) => ({ p: gbdt.predict(r), y0: r.o48.r0, y20: r.o48.r20, sl: r.o48.sl, yr: r.yr }));
  const thr5 = [...sc].sort((a, b) => b.p - a.p)[Math.floor(sc.length * 0.05)].p;
  const thr10 = [...sc].sort((a, b) => b.p - a.p)[Math.floor(sc.length * 0.10)].p;
  const thr20 = [...sc].sort((a, b) => b.p - a.p)[Math.floor(sc.length * 0.20)].p;
  const t5 = sc.filter((x) => x.p >= thr5), t10 = sc.filter((x) => x.p >= thr10), t20 = sc.filter((x) => x.p >= thr20);
  const f = (s) => `n=${s.length}: ${mean(s.map((x) => x.y0)).toFixed(2)}% / G20 ${mean(s.map((x) => x.y20)).toFixed(2)}% (SL ${(mean(s.map((x) => x.sl)) * 100).toFixed(0)}%)`;
  console.log(`  ${nm.padEnd(15)} | top20% ${f(t20)} | top10% ${f(t10)} | top5% ${f(t5)}`);
  if (nm.includes('21-24')) {
    console.log('    by yr (top10%):', [2021, 2022, 2023, 2024].map((yr) => { const s = t10.filter((x) => x.yr === yr); return `${yr}:${mean(s.map((x) => x.y0)).toFixed(1)}%(n=${s.length})`; }).join(' | '));
  }
}
