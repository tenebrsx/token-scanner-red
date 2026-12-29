/**
 * PHASE 106 — THE ULTIMATE 4-DATASET SHOWDOWN & EXECUTIONER TORTURE TEST
 *
 * Tests combining our 3 verified breakthroughs across `2021–2024` + `H1 2025` + `UNSEEN 223` + `18M 1m` (`113.94M` bars):
 *   A. `SOFT_CLOSE` (`1h` closed-bar stop at `slLeft < 0.25..0.35 × slDist`, keeping `SL8/50` catastrophic wick)
 *      vs `MON_V2` (`P(SL) >= 0.55`) vs `SOFT_CLOSE + MON_V2` vs `NO STOP-MOD`!
 *      WITH HONEST `GAP+0%`, `GAP+5%`, AND `GAP+20%` (even taxing `SOFT_CLOSE` with `GAP+5%` to crush illusions!)
 *   B. `SIGNAL_ENGINE_V2`:
 *      1) `SYS_CRASH_25_48`: `fl >= 50%` & `r24 <= -25%` (`48h`, NO `stateMachine` wait!)
 *      2) `SYS_CRASH_20_24`: `fl >= 50%` & `r24 <= -20%` (`24h`, NO `stateMachine` wait!)
 *      3) `CHoCH_FS_V2`    : `CHoCH + cvd <= -4 + fund < 0 + r24 >= 15%` (`48h`)
 *      4) `CAP` + `FS` + `SS_INV_48`
 *      With `EX-5C` (drop top 5 coins!), `YEAR-BY-YEAR` (`2021..2026`), and `10s×10%` / `20s×5%` (`<=1.0x` strict)!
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

// --- PART 1: FAIR `SOFT_CLOSE` vs `MON_V2` STRESS (TAXING `SOFT_CLOSE` WITH `0%`, `2%`, `5%`, `10%` SLIP!) ---
function testExitMode(ds, { softFrac = 0, monThr = 0, red72 = false, hardGap = 20, softSlip = 0 }) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), trs = 0, sls = 0, exs = 0;
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) {
      const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq;
      const d = (pk - eq) / pk * 100; dd = Math.max(dd, d);
      if (d >= 15) brk = true; else if (d <= 7.5) brk = false;
      cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1);
    }
  };
  for (const t of ds) {
    fl(t.ts);
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= 10) continue;
    const rawM = eq * 0.10 * (brk ? 0.5 : 1);
    const used = open.reduce((s, o) => s + o.m, 0);
    const m = Math.min(eq - used, rawM);
    if (m < Math.max(10, rawM * 0.5)) continue;
    const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8)));
    let r = hardGap > 0 ? t.ex48G20[0] : t.ex48[0], exTs = t.ex48[1], re = t.ex48[2];
    if ((softFrac > 0 || monThr > 0) && t.snaps?.length) {
      for (const s of t.snaps) {
        if (s[17] >= t.ex48[1]) break;
        if (s[0] < 60 || s[0] % 60 !== 0) continue;
        const softHit = softFrac > 0 && s[13] / slDist < softFrac;
        const monHit = monThr > 0 && predV2(t, s) >= monThr;
        if (softHit || monHit) {
          r = s[1] + s[14] - (hardGap > 0 ? 0.50 : 0.12) - softSlip;
          exTs = s[17]; re = softHit ? 'SOFT' : 'MON'; exs++; break;
        }
      }
    }
    if (re === 'E' && red72 && r <= 0 && t.code !== 'STRONG_SHORT') {
      r = hardGap > 0 ? (t.ex72G20 ? t.ex72G20[0] : t.ex72[0] - 0.38) : t.ex72[0]; exTs = t.ex72[1];
    }
    if (re === 'S') sls++; trs++;
    act.add(t.sym); open.push({ sym: t.sym, exTs, m, pnl: Math.max(-m, m * (r / 100)) });
  }
  fl(1e15);
  return { eq, dd, slPct: trs ? sls / trs * 100 : 0, exs, trs };
}

console.log('=== PART 1: `18M 1m` (`113.94M` REAL 1m BARS) FAIR `SOFT_CLOSE` vs `MON_V2` SLIPPAGE TORTURE ===');
console.log(`${'Mode (10s×10%, <=1x, 0 tilt)'.padEnd(34)} | G0 eq (DD,SL)       | G20 eq [0% slip]    | G20 eq [2% slip]    | G20 eq [5% slip]    | G20 eq [10% slip]`);
for (const [nm, cfg] of [
  ['BASE (hard SL8/50 only)',          {}],
  ['MON_V2 >= 0.55',                   { monThr: 0.55 }],
  ['MON_V2 >= 0.55 + RED72',           { monThr: 0.55, red72: true }],
  ['SOFT slLeft < 0.25',               { softFrac: 0.25 }],
  ['SOFT slLeft < 0.30',               { softFrac: 0.30 }],
  ['SOFT slLeft < 0.30 + RED72',       { softFrac: 0.30, red72: true }],
  ['SOFT < 0.25 + MON_V2 >= 0.60',     { softFrac: 0.25, monThr: 0.60 }],
  ['SOFT < 0.25 + MON_V2 >= 0.60 + R72',{ softFrac: 0.25, monThr: 0.60, red72: true }],
  ['SOFT < 0.30 + MON_V2 >= 0.55 + R72',{ softFrac: 0.30, monThr: 0.55, red72: true }]
]) {
  const g0 = testExitMode(raw18, { ...cfg, hardGap: 0, softSlip: 0 });
  const s0 = testExitMode(raw18, { ...cfg, hardGap: 20, softSlip: 0 });
  const s2 = testExitMode(raw18, { ...cfg, hardGap: 20, softSlip: 2 });
  const s5 = testExitMode(raw18, { ...cfg, hardGap: 20, softSlip: 5 });
  const s10 = testExitMode(raw18, { ...cfg, hardGap: 20, softSlip: 10 });
  console.log(`${nm.padEnd(34)} | $${g0.eq.toFixed(0).padStart(5)}(${g0.dd.toFixed(0).padStart(2)}%,${g0.slPct.toFixed(0).padStart(2)}%)     | $${s0.eq.toFixed(0).padStart(5)}(${s0.dd.toFixed(0).padStart(2)}%,${s0.slPct.toFixed(0).padStart(2)}%)     | $${s2.eq.toFixed(0).padStart(5)}(${s2.dd.toFixed(0).padStart(2)}%)        | $${s5.eq.toFixed(0).padStart(5)}(${s5.dd.toFixed(0).padStart(2)}%)        | $${s10.eq.toFixed(0).padStart(5)}(${s10.dd.toFixed(0).padStart(2)}%)`);
}

// --- PART 2: FULL `SIGNAL_ENGINE_V2` PORTFOLIO SIM (`2021-24` + `H1_25` + `UNSEEN 223`) ---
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
      if (flNow >= 50 && r24 <= -25) tags.push('SC25_48');
      if (flNow >= 50 && r24 <= -20) tags.push('SC20_24');
      if (!tags.length) continue;

      const atr = calcAtr(slc, 14) || cl * 0.03;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const simOne = (tag, isS, holdH) => {
        if (ts - (last[tag] || 0) < HOUR_MS) return;
        last[tag] = ts;
        const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist;
        const tp = (tag === 'CAP' || tag.startsWith('SC')) ? ePx * 2 : 0;
        let q = fi + 1, cf = 0, mfe = 0, ex = null, exG20 = null, ex72 = null, ex72G20 = null; const snaps = [];
        for (let f = 1; f <= Math.max(holdH, tag === 'SC20_24' ? 24 : 72); f++) {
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
          if (f <= holdH - 2) { const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100; snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]); }
          if (f === holdH) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex = [gR + fAcc - 0.12, bts, 'E']; exG20 = [gR + fAcc - 0.50, bts]; }
          if (holdH === 48 && f === 72) { const gR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100; ex72 = [gR + fAcc - 0.12, bts, 'E']; ex72G20 = [gR + fAcc - 0.50, bts]; }
        }
        if (ex) trs.push({ yr: new Date(ts).getUTCFullYear(), sym, ts, tag, chg: r24, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flNow, br: brNow }, ex48: ex, ex48G20: exG20, ex72: ex72 || ex, ex72G20: ex72G20 || exG20, snaps });
      };
      for (const tg of tags) simOne(tg, tg === 'FS' || tg === 'FS_V2', tg === 'SC20_24' ? 24 : 48);
    }
  }
  return trs.sort((a, b) => a.ts - b.ts);
}

const [t21, tH1, tNw] = await Promise.all([
  load1hDir(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')).then(buildTrades),
  loadH1_25_as1h().then(buildTrades),
  load1hDir(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding')).then(buildTrades)
]);

function runV2(arr, { allow, maxOpen = 10, pct = 0.10, softFrac = 0, monThr = 0, red72 = false, gap = 0, softSlip = 0, dropSyms = null }) {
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
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
    const rawM = eq * pct * (brk ? 0.5 : 1);
    const used = open.reduce((s, o) => s + o.m, 0);
    const m = Math.min(eq - used, rawM);
    if (m < Math.max(10, rawM * 0.5)) continue;
    const slDist = Math.max(2, t.e.slDistPct);
    let r = gap > 0 ? t.ex48G20[0] : t.ex48[0], exTs = t.ex48[1], re = t.ex48[2];
    if ((softFrac > 0 || monThr > 0) && t.snaps.length) {
      for (const s of t.snaps) {
        if (s[17] >= t.ex48[1]) break;
        if (s[0] < 60 || s[0] % 60 !== 0) continue;
        const sh = softFrac > 0 && s[13] / slDist < softFrac;
        const mh = monThr > 0 && predV2(t, s) >= monThr;
        if (sh || mh) { r = s[1] + s[14] - (gap > 0 ? 0.50 : 0.12) - softSlip; exTs = s[17]; re = sh ? 'SOFT' : 'MON'; break; }
      }
    }
    if (re === 'E' && red72 && r <= 0 && t.tag !== 'SS_INV' && t.tag !== 'SC20_24') {
      r = gap > 0 ? t.ex72G20[0] : t.ex72[0]; exTs = t.ex72[1];
    }
    if (re === 'S') sls++; trs++;
    act.add(t.sym); open.push({ sym: t.sym, yr: t.yr, exTs, m, pnl: Math.max(-m, m * (r / 100)) });
  }
  fl(1e15);
  return { eq, dd, trs, slPct: trs ? sls / trs * 100 : 0, byYr, bySym };
}

console.log('\n=== PART 2: SIGNAL_ENGINE_V2 3-DATASET ALL-WEATHER SHOWDOWN (<=1.0x, ZERO TRADE LIMIT) ===');
console.log(`${'Book'.padEnd(36)} | ${'21-24 G0/G20 (DD,n)'.padEnd(22)} | ${'H1_25 G0/G20'.padEnd(13)} | ${'New223 G0/G20'.padEnd(13)} | 21-24 yrs (G0)`);
for (const [nm, cfg] of [
  ['OLD BASE (FS+CAP+SS, 10s×10%)',      { allow: new Set(['FS', 'CAP', 'SS_INV']) }],
  ['OLD + MON_V2 0.55 + R72 (10s×10%)',  { allow: new Set(['FS', 'CAP', 'SS_INV']), monThr: 0.55, red72: true }],
  ['OLD + SOFT<0.25 + R72 (10s×10%)',    { allow: new Set(['FS', 'CAP', 'SS_INV']), softFrac: 0.25, red72: true }],
  ['V2: FS_V2+SS+SC25_48 (10s×10%)',     { allow: new Set(['FS_V2', 'SS_INV', 'SC25_48']) }],
  ['V2: FS_V2+SS+SC25_48 + SOFT<.25+R72',{ allow: new Set(['FS_V2', 'SS_INV', 'SC25_48']), softFrac: 0.25, red72: true }],
  ['V2: FS_V2+SS+SC25_48 + MON55+R72',   { allow: new Set(['FS_V2', 'SS_INV', 'SC25_48']), monThr: 0.55, red72: true }],
  ['V2: FS_V2+SS+SC20_24 (10s×10%)',     { allow: new Set(['FS_V2', 'SS_INV', 'SC20_24']) }],
  ['V2: FS_V2+SS+SC20_24 + MON55',       { allow: new Set(['FS_V2', 'SS_INV', 'SC20_24']), monThr: 0.55 }],
  ['V2: FS_V2+CAP+SS+SC25_48 (20s×5%)',  { allow: new Set(['FS_V2', 'CAP', 'SS_INV', 'SC25_48']), maxOpen: 20, pct: 0.05 }],
  ['V2: ALL + SOFT<.25 + R72 (20s×5%)',  { allow: new Set(['FS_V2', 'CAP', 'SS_INV', 'SC25_48']), maxOpen: 20, pct: 0.05, softFrac: 0.25, red72: true }],
  ['V2: ALL + MON55 + R72 (20s×5%)',     { allow: new Set(['FS_V2', 'CAP', 'SS_INV', 'SC25_48']), maxOpen: 20, pct: 0.05, monThr: 0.55, red72: true }],
  ['V2: FS_V2+SS+SC25+SC20 (10s×10%)',   { allow: new Set(['FS_V2', 'SS_INV', 'SC25_48', 'SC20_24']) }],
  ['V2: FS_V2+SS+SC25+SC20+MON55+R72',   { allow: new Set(['FS_V2', 'SS_INV', 'SC25_48', 'SC20_24']), monThr: 0.55, red72: true }],
  ['V2: FS_V2+SS+SC25+SC20+SOFT.25+R72', { allow: new Set(['FS_V2', 'SS_INV', 'SC25_48', 'SC20_24']), softFrac: 0.25, red72: true }],
  ['V2: FS_V2+SS+SC25_48 (20s×5%)',      { allow: new Set(['FS_V2', 'SS_INV', 'SC25_48']), maxOpen: 20, pct: 0.05 }],
  ['V2: FS_V2+SS+SC25+SC20 (20s×5%)',    { allow: new Set(['FS_V2', 'SS_INV', 'SC25_48', 'SC20_24']), maxOpen: 20, pct: 0.05 }],
  ['V2: FS_V2+SS+SC25_48+MON55(20s×5%)', { allow: new Set(['FS_V2', 'SS_INV', 'SC25_48']), maxOpen: 20, pct: 0.05, monThr: 0.55, red72: true }]
]) {
  const a0 = runV2(t21, { ...cfg, gap: 0 }), a20 = runV2(t21, { ...cfg, gap: 20 });
  const h0 = runV2(tH1, { ...cfg, gap: 0 }), h20 = runV2(tH1, { ...cfg, gap: 20 });
  const n0 = runV2(tNw, { ...cfg, gap: 0 }), n20 = runV2(tNw, { ...cfg, gap: 20 });
  const ys = [2021, 2022, 2023, 2024].map((y) => `${String(y).slice(2)}:${(a0.byYr[y] || 0).toFixed(0)}`).join(' ');
  console.log(`${nm.padEnd(36)} | $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)}(${a0.dd.toFixed(0).padStart(2)}%,${String(a0.trs).padStart(3)}) | $${h0.eq.toFixed(0).padStart(4)}/$${h20.eq.toFixed(0).padStart(4)} | $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)} | ${ys}`);
}

// EX-5C check on top V2 contender!
const topCfg = { allow: new Set(['FS_V2', 'SS_INV', 'SC25_48', 'SC20_24']), softFrac: 0.25, red72: true };
for (const [dn, ds] of [['21-24', t21], ['H1_25', tH1], ['New223', tNw]]) {
  const full = runV2(ds, { ...topCfg, gap: 0 });
  const top5 = new Set([...full.bySym.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map((x) => x[0]));
  const ex5 = runV2(ds, { ...topCfg, gap: 0, dropSyms: top5 });
  console.log(`EX-5C ${dn}: FULL $${full.eq.toFixed(0)} -> EX-5C $${ex5.eq.toFixed(0)} (dropped: ${[...top5].join(',')})`);
}
