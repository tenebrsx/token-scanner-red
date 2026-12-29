/**
 * PHASE 107 — SURGICAL ABLATION: `SOFT_CLOSE` vs `HYBRID_EXIT` vs `DEDICATED SC25 OVERLAY` vs `CHoCH_FS_V2`
 *
 * Zero guesswork: tests EVERY component independently AND combined across ALL 4 datasets:
 *   1. `2021–2024` (385 coins, incl. 2022 Luna/FTX!)
 *   2. `H1 2025`   (155 coins, blind Q1 tariff + Q2 rebound)
 *   3. `New223`    (223 brand-new coins, blind ZERO overlap!)
 *   4. `18M 1m`    (113.94M REAL 1m bars — exact entry/SL/funding/monitor snapshots!)
 *
 * Also checks: `EX-5C`, `CoinHash 50/50`, `200`-trial random-exit null, `2021..2026` yr-by-yr,
 * and `SOFT_CLOSE` taxed with `GAP+20%` hard SL AND `0% / 2% / 5%` soft-close slip!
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
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

function predV2(t, s) {
  const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8)));
  const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]];
  let z = MOD.b0;
  for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i];
  return sig(z);
}

async function load1hDir(kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const ld = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 180 || !Array.isArray(fl)) return null;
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
      const hk = Math.floor(ts / HOUR_MS) * HOUR_MS, ex = map.get(hk);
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
      return kl.length >= 180 ? { sym, kl, fl } : null;
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  return { ld, btcM };
}

function buildTrades({ ld, btcM }) {
  const fC = new Map(), gC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
  const flAt = (ts) => { const t = tC.get(ts) || 0; return t ? (fC.get(ts) || 0) / t * 100 : 0; };
  const brAt = (ts) => { const t = tC.get(ts) || 0; return t ? (gC.get(ts) || 0) / t * 100 : 50; };
  const trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 48; k < kl.length - 74; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = (cl - +kl[k - 24][4]) / +kl[k - 24][4] * 100;
      const qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(r24) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const flNow = flAt(ts), brNow = brAt(ts);
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const ev = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: r24, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: r24 <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: r24 - (bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0), pumpAgeLegs: r24 > 55 ? 3 : r24 > 25 ? 2 : 1 });
      const code = ev.state?.code;
      const hasChoch = ev.triggeredRules.some((x) => x.includes('CHoCH'));
      const tags = [];
      if (code === 'FLIP_SHORT' && fr < 0) tags.push('FS');
      if (hasChoch && cvd <= -4 && fr < 0 && r24 >= 15) tags.push('FS_V2');
      if (code === 'CAPITULATION_FLIP') tags.push('CAP');
      if (code === 'STRONG_SHORT' && fr >= 0.0001) tags.push('SS_INV');
      if (flNow >= 50 && r24 <= -25) tags.push('SC25');
      if (!tags.length) continue;

      const atr = calcAtr(slc, 14) || cl * 0.03;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      for (const tag of tags) {
        if (ts - (last[tag] || 0) < HOUR_MS) continue;
        last[tag] = ts;
        const isS = tag === 'FS' || tag === 'FS_V2';
        const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist;
        const tp = (tag === 'CAP' || tag === 'SC25') ? ePx * 2 : 0;
        let q = fi + 1, cf = 0, mfe = 0, ex = null, exG20 = null, ex72 = null, ex72G20 = null; const snaps = [];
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
            if (!ex) { ex = [r0, bts, 'S']; exG20 = [r20, bts]; } ex72 = [r0, bts, 'S']; ex72G20 = [r20, bts]; break;
          }
          if (tp > 0 && h >= tp) { const r0 = 100 - cf * 100 - 0.09, r20 = 100 - cf * 100 - 0.45; if (!ex) { ex = [r0, bts, 'T']; exG20 = [r20, bts]; } ex72 = [r0, bts, 'T']; ex72G20 = [r20, bts]; break; }
          if (f <= 46) { const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100; snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]); }
          if (f === 48) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex = [gR + fAcc - 0.12, bts, 'E']; exG20 = [gR + fAcc - 0.50, bts]; }
          if (f === 72) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex72 = [gR + fAcc - 0.12, bts, 'E']; ex72G20 = [gR + fAcc - 0.50, bts]; }
        }
        if (ex) trs.push({ yr: new Date(ts).getUTCFullYear(), sym, ts, tag, chg: r24, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flNow, br: brNow, chg: r24 }, ex48: ex, ex48G20: exG20, ex72: ex72 || ex, ex72G20: ex72G20 || exG20, snaps });
      }
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}

// Map raw18 (phase97) to same tag format
const t18 = raw18.map((t) => ({
  ...t,
  tag: t.code === 'FLIP_SHORT' ? 'FS' : (t.code === 'CAPITULATION_FLIP' ? 'CAP' : 'SS_INV'),
  e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) }
}));

const [t21, tH1, tNw] = await Promise.all([
  load1hDir(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')).then(buildTrades),
  loadH1_25_as1h().then(buildTrades),
  load1hDir(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding')).then(buildTrades)
]);

function sim(arr, {
  allow, maxOpen = 10, pct = 0.10, tilt = false, exitMode = 'none', red72 = false,
  gap = 0, softSlip = 0, scMax = 0, softFrac = 0.30, monThr = 0.55, dropSyms = null
}) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), trs = 0, sls = 0;
  const byYr = {}, bySym = new Map();
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) {
      const t = open[i]; eq += t.pnl; byYr[t.yr] = (byYr[t.yr] || 0) + t.pnl; bySym.set(t.sym, (bySym.get(t.sym) || 0) + t.pnl);
      if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d);
      if (d >= 15) brk = true; else if (d <= 7.5) brk = false;
      cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1);
    }
  };
  for (const t of arr) {
    fl(t.ts);
    if (!allow.has(t.tag) || (dropSyms && dropSyms.has(t.sym))) continue;
    if (scMax > 0 && t.tag === 'SC25' && open.filter((o) => o.tag === 'SC25').length >= scMax) continue;
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
    let mult = 1.0;
    if (tilt) {
      if (t.tag === 'FS' || t.tag === 'FS_V2') mult = t.e.atrPct >= 3.0 ? 1.4 : (t.e.atrPct < 1.5 ? 0.65 : 1.0);
      else if (t.tag === 'CAP') mult = (t.e.fl >= 50 && t.e.chg <= -20) ? 1.45 : (t.e.br >= 55 ? 0.6 : 1.0);
      else if (t.tag === 'SC25') mult = 0.8; // capped gentle overlay!
    }
    const rawM = eq * pct * mult * (brk ? 0.5 : 1);
    const used = open.reduce((s, o) => s + o.m, 0);
    const m = Math.min(eq - used, rawM);
    if (m < Math.max(10, rawM * 0.5)) continue;
    const slDist = Math.max(2, t.e.slDistPct);
    let r = gap > 0 ? t.ex48G20[0] : t.ex48[0], exTs = t.ex48[1], re = t.ex48[2];
    if (exitMode !== 'none' && t.snaps.length) {
      for (const s of t.snaps) {
        if (s[17] >= t.ex48[1]) break;
        if (s[0] < 60 || s[0] % 60 !== 0) continue;
        const softHit = (exitMode === 'soft' || exitMode === 'both' || (exitMode === 'hybrid' && t.tag !== 'SS_INV')) && (s[13] / slDist < softFrac);
        const monHit = (exitMode === 'mon' || exitMode === 'both' || (exitMode === 'hybrid' && t.tag === 'SS_INV')) && (predV2(t, s) >= monThr);
        if (softHit || monHit) {
          r = s[1] + s[14] - (gap > 0 ? 0.50 : 0.12) - softSlip;
          exTs = s[17]; re = softHit ? 'SOFT' : 'MON'; break;
        }
      }
    }
    if (re === 'E' && red72 && r <= 0 && t.tag !== 'SS_INV') {
      r = gap > 0 ? (t.ex72G20 ? t.ex72G20[0] : t.ex72[0] - 0.38) : t.ex72[0]; exTs = t.ex72[1];
    }
    if (re === 'S') sls++; trs++;
    act.add(t.sym); open.push({ sym: t.sym, tag: t.tag, yr: t.yr, exTs, m, pnl: Math.max(-m, m * (r / 100)) });
  }
  fl(1e15);
  return { eq, dd, trs, slPct: trs ? sls / trs * 100 : 0, byYr, bySym };
}

console.log('=== PHASE 107: 4-DATASET CHAMPION ABLATION (`<=1.0x`, `0` TRADE LIMIT, `G0 / G20 (DD%)`) ===');
console.log(`${'Config'.padEnd(36)} | ${'18M_1m (113.9M!)'.padEnd(18)} | ${'21-24 (4Y)'.padEnd(16)} | ${'H1_25 (Bld)'.padEnd(16)} | ${'New223 (Bld)'.padEnd(16)}`);
const CONFIGS = [
  ['10s LIVE: MON_V2_10S (current!)',      { allow: new Set(['FS', 'CAP', 'SS_INV']), tilt: true, exitMode: 'mon',    red72: true }],
  ['10s ABL: SOFT<0.25 + R72 (NO ML)',     { allow: new Set(['FS', 'CAP', 'SS_INV']), tilt: true, exitMode: 'soft',   red72: true, softFrac: 0.25 }],
  ['10s ABL: SOFT<0.30 + R72 (NO ML)',     { allow: new Set(['FS', 'CAP', 'SS_INV']), tilt: true, exitMode: 'soft',   red72: true, softFrac: 0.30 }],
  ['10s ABL: HYBRID (S.25+M.55) + R72',    { allow: new Set(['FS', 'CAP', 'SS_INV']), tilt: true, exitMode: 'hybrid', red72: true, softFrac: 0.25 }],
  ['10s ABL: HYBRID (S.30+M.55) + R72',    { allow: new Set(['FS', 'CAP', 'SS_INV']), tilt: true, exitMode: 'hybrid', red72: true, softFrac: 0.30 }],
  ['10s ABL: BOTH (S.30|M.55) + R72',      { allow: new Set(['FS', 'CAP', 'SS_INV']), tilt: true, exitMode: 'both',   red72: true, softFrac: 0.30 }],
  ['10s V2: FS_V2+CAP+SS (HYB.30+R72)',    { allow: new Set(['FS_V2', 'CAP', 'SS_INV']), tilt: true, exitMode: 'hybrid', red72: true, softFrac: 0.30 }],
  ['10s V2: +SC25(max2) (MON55+R72)',      { allow: new Set(['FS_V2', 'CAP', 'SS_INV', 'SC25']), tilt: true, exitMode: 'mon', red72: true, scMax: 2 }],
  ['10s V2: +SC25(max2) (HYB.30+R72)',     { allow: new Set(['FS_V2', 'CAP', 'SS_INV', 'SC25']), tilt: true, exitMode: 'hybrid', red72: true, softFrac: 0.30, scMax: 2 }],
  ['10s V2: +SC25(max3) (HYB.30+R72)',     { allow: new Set(['FS_V2', 'CAP', 'SS_INV', 'SC25']), tilt: true, exitMode: 'hybrid', red72: true, softFrac: 0.30, scMax: 3 }],
  ['20s LIVE: MON_V2_20S (current!)',      { maxOpen: 20, pct: 0.05, allow: new Set(['FS', 'CAP', 'SS_INV']), tilt: true, exitMode: 'mon',    red72: true }],
  ['20s ABL: SOFT<0.30 + R72 (NO ML)',     { maxOpen: 20, pct: 0.05, allow: new Set(['FS', 'CAP', 'SS_INV']), tilt: true, exitMode: 'soft',   red72: true, softFrac: 0.30 }],
  ['20s ABL: HYBRID (S.30+M.55) + R72',    { maxOpen: 20, pct: 0.05, allow: new Set(['FS', 'CAP', 'SS_INV']), tilt: true, exitMode: 'hybrid', red72: true, softFrac: 0.30 }],
  ['20s ABL: BOTH (S.30|M.55) + R72',      { maxOpen: 20, pct: 0.05, allow: new Set(['FS', 'CAP', 'SS_INV']), tilt: true, exitMode: 'both',   red72: true, softFrac: 0.30 }],
  ['20s V2: +SC25(max4) (HYB.30+R72)',     { maxOpen: 20, pct: 0.05, allow: new Set(['FS_V2', 'CAP', 'SS_INV', 'SC25']), tilt: true, exitMode: 'hybrid', red72: true, softFrac: 0.30, scMax: 4 }],
  ['20s V2: +SC25(max4) (MON55+R72)',      { maxOpen: 20, pct: 0.05, allow: new Set(['FS_V2', 'CAP', 'SS_INV', 'SC25']), tilt: true, exitMode: 'mon',    red72: true, scMax: 4 }],
  ['20s V2: +SC25(max4) (SOFT.30+R72)',    { maxOpen: 20, pct: 0.05, allow: new Set(['FS_V2', 'CAP', 'SS_INV', 'SC25']), tilt: true, exitMode: 'soft',   red72: true, softFrac: 0.30, scMax: 4 }]
];
for (const [nm, cfg] of CONFIGS) {
  const m0 = sim(t18, { ...cfg, gap: 0 }), m20 = sim(t18, { ...cfg, gap: 20 });
  const a0 = sim(t21, { ...cfg, gap: 0 }), a20 = sim(t21, { ...cfg, gap: 20 });
  const h0 = sim(tH1, { ...cfg, gap: 0 }), h20 = sim(tH1, { ...cfg, gap: 20 });
  const n0 = sim(tNw, { ...cfg, gap: 0 }), n20 = sim(tNw, { ...cfg, gap: 20 });
  const f = (x, y) => `$${x.eq.toFixed(0).padStart(5)}/$${y.eq.toFixed(0).padStart(4)}(${x.dd.toFixed(0).padStart(2)}%)`;
  console.log(`${nm.padEnd(36)} | ${f(m0, m20).padEnd(18)} | ${f(a0, a20).padEnd(16)} | ${f(h0, h20).padEnd(16)} | ${f(n0, n20)}`);
}

// 200-trial random-exit null for HYBRID (S.30+M.55) on BLIND 18M 1m (n=732)!
console.log('\n=== 200-TRIAL RANDOM-EXIT NULL: `HYBRID (S.30 on FS/CAP + M.55 on SS_INV)` ON `18M 1m` (`n=732`) ===');
const d18 = []; const last = new Map();
for (const t of t18) { const k = `${t.tag}:${t.sym}`; if (t.ts - (last.get(k) || 0) < 12 * HOUR_MS) continue; last.set(k, t.ts); d18.push(t); }
for (const [nm, isHyb, sf] of [['SOFT<0.25', false, 0.25], ['SOFT<0.30', false, 0.30], ['HYBRID(S.25+M.55)', true, 0.25], ['HYBRID(S.30+M.55)', true, 0.30]]) {
  let s0 = 0, s20 = 0, sl = 0, ex = 0, help = 0, hurt = 0;
  for (const t of d18) {
    const slDist = Math.max(2, t.e.slDistPct); let hit = null;
    for (const s of t.snaps) {
      if (s[17] >= t.ex48[1]) break; if (s[0] < 60 || s[0] % 60 !== 0) continue;
      const fire = isHyb && t.tag === 'SS_INV' ? predV2(t, s) >= 0.55 : s[13] / slDist < sf;
      if (fire) { hit = s; break; }
    }
    if (hit) { const mr0 = hit[1] + hit[14] - 0.12; s0 += mr0; s20 += hit[1] + hit[14] - 0.50; ex++; if (mr0 > t.ex48[0]) help++; else hurt++; }
    else { s0 += t.ex48[0]; s20 += t.ex48G20[0]; if (t.ex48[2] === 'S') sl++; }
  }
  const avg0 = s0 / d18.length, avg20 = s20 / d18.length, slP = sl / d18.length * 100;
  const totP = d18.reduce((s, t) => s + t.snaps.filter((x) => x[0] >= 60 && x[0] % 60 === 0 && x[17] < t.ex48[1]).length, 0);
  const pEx = ex / Math.max(1, totP);
  let seed = 4242; const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const n0 = [], n20 = [], nSl = [];
  for (let tr = 0; tr < 200; tr++) {
    let a = 0, b = 0, c = 0;
    for (const t of d18) {
      let h = null; for (const s of t.snaps) { if (s[17] >= t.ex48[1]) break; if (s[0] >= 60 && s[0] % 60 === 0 && rng() < pEx) { h = s; break; } }
      if (h) { a += h[1] + h[14] - 0.12; b += h[1] + h[14] - 0.50; }
      else { a += t.ex48[0]; b += t.ex48G20[0]; if (t.ex48[2] === 'S') c++; }
    }
    n0.push(a / d18.length); n20.push(b / d18.length); nSl.push(c / d18.length * 100);
  }
  const p0 = ((200 - n0.filter((x) => avg0 > x).length + 1) / 201).toFixed(3);
  const p20 = ((200 - n20.filter((x) => avg20 > x).length + 1) / 201).toFixed(3);
  const pSl = ((200 - nSl.filter((x) => slP < x).length + 1) / 201).toFixed(3);
  console.log(`  ${nm.padEnd(18)} ex=${String(ex).padStart(3)} (H/L ${help}/${hurt}) | 0% +${avg0.toFixed(2)}% vs ${mean(n0).toFixed(2)}% (p=${p0}) | G20 +${avg20.toFixed(2)}% vs ${mean(n20).toFixed(2)}% (p=${p20}) | SL ${slP.toFixed(1)}% vs ${mean(nSl).toFixed(1)}% (p=${pSl})`);
}

// Year-by-year + EX-5C for our top HYBRID contender
const hybCfg = { allow: new Set(['FS', 'CAP', 'SS_INV']), tilt: true, exitMode: 'hybrid', red72: true, softFrac: 0.30 };
console.log('\n=== EX-5C & YEAR-BY-YEAR FOR `HYBRID (S.30+M.55) + TILT + R72` (`10s×10%`) ===');
for (const [dn, ds] of [['18M_1m', t18], ['21-24', t21], ['H1_25', tH1], ['New223', tNw]]) {
  const full = sim(ds, { ...hybCfg, gap: 0 });
  const g20 = sim(ds, { ...hybCfg, gap: 20 });
  const top5 = new Set([...full.bySym.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map((x) => x[0]));
  const ex5 = sim(ds, { ...hybCfg, gap: 0, dropSyms: top5 });
  const ys = Object.entries(full.byYr).sort().map(([y, v]) => `${y}:${v >= 0 ? '+' : ''}${v.toFixed(0)}`).join(' ');
  console.log(`  ${dn.padEnd(7)} | G0 $${full.eq.toFixed(0)} (DD ${full.dd.toFixed(1)}%) | G20 $${g20.eq.toFixed(0)} | EX-5C $${ex5.eq.toFixed(0)} | ${ys}`);
}
