/**
 * PHASE 82 — `P24` (`dFlush/dt`), `P25` (`CAP` Selection/Wick Absorption), & `P26` (`FS_WIDE` Negative-Funding Pump Fade!)
 *
 * Strictly causal across ALL 3 multi-year datasets (`>= 2021–2026`):
 *   1. `BLIND 2021–2024` (`387` coins, `4` years incl. `2022` Luna/FTX!)
 *   2. `BLIND H1 2025`   (`155` coins, `15m` + `20,352` `BTCUSDT` bars!)
 *   3. `UNSEEN 223`      (`223` brand-new `2025–2026` listings!)
 *
 * Tests:
 *   P24: `flushRate >= 50%` split by `dFlush6h = fl(t) - fl(t-6h)` & `dFlush12h` (expanding panic vs exhaustion peak!)
 *   P25: Within `flushRate >= 50%`, compare 6 strictly causal signals (lower-wick absorption `(c-l)/(h-l)`,
 *        `qv24`, `chg24h`, `btcRel`, `fundBps`, `volSurge`) via Spearman `ρ_S` + buckets + portfolio replacement!
 *   P26: Does `FLIP_SHORT` throw away 80% of the 6-year negative-funding pump-fade edge?
 *        Test raw `chg24h >= +15% / +20% / +25%` × `fundBps <= -1 / -3 / -5 / -10 bp` (NO `stateMachine` veto!)
 *        plus `CLOSE < HIGH` fade confirmation under `G0 / G10 / G20`, year-by-year, AND worst-5 trades!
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
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function ranks(arr) { const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]); const r = new Float64Array(arr.length); for (let i = 0; i < idx.length; ) { let j = i; while (j < idx.length && idx[j][0] === idx[i][0]) j++; const avg = 0.5 * (i + j - 1); for (let k = i; k < j; k++) r[idx[k][1]] = avg; i = j; } return r; }
function sp(xs, ys) { const v = []; for (let i = 0; i < xs.length; i++) if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) v.push([xs[i], ys[i]]); if (v.length < 20) return { n: v.length, rho: 0 }; const rx = ranks(v.map(a=>a[0])), ry = ranks(v.map(a=>a[1])); const mx = mean([...rx]), my = mean([...ry]); let num = 0, dx = 0, dy = 0; for (let i = 0; i < rx.length; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; } return { n: v.length, rho: dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0 }; }
function dedup(evs, cdMs = 12 * HOUR_MS) { const last = new Map(), out = []; for (const e of [...evs].sort((a, b) => a.ts - b.ts)) { const k = `${e.code || 'FS'}:${e.sym}`; if (e.ts - (last.get(k) || 0) < cdMs) continue; last.set(k, e.ts); out.push(e); } return out; }

async function load1h(kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const fCnt = new Map(), gCnt = new Map(), tCnt = new Map(), loaded = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 150 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tCnt.set(ts, (tCnt.get(ts) || 0) + 1); if (chg > 0) gCnt.set(ts, (gCnt.get(ts) || 0) + 1); if (chg <= -8) fCnt.set(ts, (fCnt.get(ts) || 0) + 1); }
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) loaded.push(c);
  }
  const flushAt = (ts) => { const t = tCnt.get(ts) || 0; return t ? ((fCnt.get(ts) || 0) / t) * 100 : 0; };
  const brAt = (ts) => { const t = tCnt.get(ts) || 0; return t ? ((gCnt.get(ts) || 0) / t) * 100 : 50; };
  const btcMap = new Map((loaded.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));

  const caps = [], fsWide = [];
  for (const { sym, kl, fl } of loaded) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0;
    for (let k = 48; k < kl.length - 50; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 24];
      if (qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const fundBps = fr * 1e4;

      // P26: raw negative-funding pump fade (chg >= +15%, fundBps <= -1bp, sample every 4h? No, dedup later!)
      if (chg >= 15 && fundBps <= -1) {
        const ePx = +kl[k + 1][1];
        if (ePx > 0) {
          const slc14 = []; for (let j = k - 15; j <= k; j++) slc14.push({ high: +kl[j][2], low: +kl[j][3], close: +kl[j][4] });
          const atr1h = calcAtr(slc14, 14) || ePx * 0.03;
          const d = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr1h * 4)), sl = ePx + d;
          const offHi = (+kl[k][2] > 0) ? ((Math.max(+kl[k][2], +kl[k - 1][2], +kl[k - 2][2]) - cl) / Math.max(+kl[k][2], +kl[k - 1][2], +kl[k - 2][2])) * 100 : 0;
          const evF = (gap) => {
            let xp = ePx, cf = 0, ei = 48;
            for (let f = 1; f <= 48; f++) { const br = kl[k + f]; if (+br[2] >= sl) { xp = Math.max(sl, +br[1]) * (1 + (gap > 0 ? 0.5 + gap : 0.2) / 100); ei = f; break; } if (f === 48) xp = +br[4]; }
            const exTs = +kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
            return { r: ((ePx - xp) / ePx) * 100 + cf * 100 - (gap > 0 ? 0.50 : 0.12), exitTs: exTs };
          };
          fsWide.push({ sym, ts, yr: new Date(ts).getUTCFullYear(), chg, fundBps, offHi, qv, fl: flushAt(ts), g0: evF(0), g10: evF(10), g20: evF(20) });
        }
      }

      if (chg > -8) continue;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcMap.get(ts) || 0, b24 = btcMap.get(ts - DAY_MS) || 0;
      const btcChg = bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: false, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - btcChg, pumpAgeLegs: 1 });
      if (res.state?.code !== 'CAPITULATION_FLIP') continue;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const atr1h = calcAtr(slc, 14) || ePx * 0.03;
      const d = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr1h * 4)), sl = ePx - d, tp = ePx * 2;
      const evC = (gap) => {
        let xp = ePx, cf = 0, ei = 48, isTp = false;
        for (let f = 1; f <= 48; f++) { const br = kl[k + f]; if (+br[3] <= sl) { xp = Math.min(sl, +br[1]) * (1 - (gap > 0 ? 0.5 + gap : 0.2) / 100); ei = f; break; } if (+br[2] >= tp) { xp = tp; isTp = true; ei = f; break; } if (f === 48) xp = +br[4]; }
        const exTs = +kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
        return { r: ((xp - ePx) / ePx) * 100 - cf * 100 - (isTp ? (gap > 0 ? 0.45 : 0.09) : (gap > 0 ? 0.50 : 0.12)), exitTs: exTs };
      };
      const curFl = flushAt(ts), hi = Math.max(...slc.slice(-3).map(c=>c.high)), lo = Math.min(...slc.slice(-3).map(c=>c.low));
      const closePos = hi > lo ? (cl - lo) / (hi - lo) : 0.5;
      caps.push({ sym, ts, code: 'CAP', chg, btcRel: chg - btcChg, qv, fundBps, vr, closePos, fl: curFl, br: brAt(ts), dFl6: curFl - flushAt(ts - 6 * HOUR_MS), dFl12: curFl - flushAt(ts - 12 * HOUR_MS), g0: evC(0), g10: evC(10), g20: evC(20) });
    }
  }
  return { caps, fsWide };
}

async function loadH1_25() {
  const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025', 'zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025', 'zips'), months: ['2025-04', '2025-05', '2025-06'] }];
  const symMonths = new Map();
  for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!symMonths.has(m[1])) symMonths.set(m[1], []); symMonths.get(m[1]).push({ dir, mo: m[2] }); } }
  const syms = [...symMonths.keys()].filter((s) => symMonths.get(s).length >= 3).sort();
  const parseK = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], c = +p[4]; if (ts > 0 && c > 0) o.push([ts, +p[1], +p[2], +p[3], c, +p[5] || 0, +p[7] || 0, +p[9] || 0]); } return o; };
  const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; };
  const btcMap = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of parseK(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcMap.set(r[0], r[4]);
  const fCnt = new Map(), gCnt = new Map(), tCnt = new Map(), loaded = [];
  for (let i = 0; i < syms.length; i += 12) {
    const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => {
      let kl = [], fl = [];
      for (const { dir, mo } of symMonths.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); kl.push(...parseK(kc)); fl.push(...parseF(fc)); }
      kl.sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); if (kl.length < 300) return null;
      for (let k = 96; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 96][4]) / Math.max(1e-12, kl[k - 96][4]) * 100; tCnt.set(ts, (tCnt.get(ts) || 0) + 1); if (chg > 0) gCnt.set(ts, (gCnt.get(ts) || 0) + 1); if (chg <= -8) fCnt.set(ts, (fCnt.get(ts) || 0) + 1); }
      return { sym, kl, fl };
    }));
    for (const c of ch) if (c) loaded.push(c);
  }
  const flushAt = (ts) => { const t = tCnt.get(ts) || 0; return t ? ((fCnt.get(ts) || 0) / t) * 100 : 0; };
  const caps = [], fsWide = [];
  for (const { sym, kl, fl } of loaded) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0;
    for (let k = 96; k < kl.length - 194; k++) {
      const r = kl[k], ts = r[0], cl = r[4], r24 = kl[k - 96][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 96]; if (qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0, fundBps = fr * 1e4;

      if (chg >= 15 && fundBps <= -1) {
        const ePx = kl[k + 1][1];
        if (ePx > 0) {
          const slc14 = []; for (let j = k - 15; j <= k; j++) slc14.push({ high: kl[j][2], low: kl[j][3], close: kl[j][4] });
          const atr = calcAtr(slc14, 14) || ePx * 0.015, d = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 8)), sl = ePx + d;
          const hi6 = Math.max(...kl.slice(k - 5, k + 1).map(x => x[2]));
          const offHi = hi6 > 0 ? ((hi6 - cl) / hi6) * 100 : 0;
          const evF = (gap) => {
            let xp = ePx, cf = 0, ei = 192;
            for (let f = 1; f <= 192; f++) { const br = kl[k + f]; if (br[2] >= sl) { xp = Math.max(sl, br[1]) * (1 + (gap > 0 ? 0.5 + gap : 0.2) / 100); ei = f; break; } if (f === 192) xp = br[4]; }
            const exTs = kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
            return { r: ((ePx - xp) / ePx) * 100 + cf * 100 - (gap > 0 ? 0.50 : 0.12), exitTs: exTs };
          };
          fsWide.push({ sym, ts, yr: 2025, chg, fundBps, offHi, qv, fl: flushAt(ts), g0: evF(0), g10: evF(10), g20: evF(20) });
        }
      }

      if (chg > -8) continue;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5], takerBuy: b[7] }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcMap.get(ts) || 0, b24 = btcMap.get(ts - DAY_MS) || 0, btcChg = bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0;
      const rv = slc.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: false, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 1.0, hasOnChainData: false, btcRelativeStrengthPct: chg - btcChg, pumpAgeLegs: 1 });
      if (res.state?.code !== 'CAPITULATION_FLIP') continue;
      const ePx = kl[k + 1][1]; if (!(ePx > 0)) continue;
      const atr = calcAtr(slc, 14) || ePx * 0.015, d = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 8)), sl = ePx - d, tp = ePx * 2;
      const evC = (gap) => {
        let xp = ePx, cf = 0, ei = 192, isTp = false;
        for (let f = 1; f <= 192; f++) { const br = kl[k + f]; if (br[3] <= sl) { xp = Math.min(sl, br[1]) * (1 - (gap > 0 ? 0.5 + gap : 0.2) / 100); ei = f; break; } if (br[2] >= tp) { xp = tp; isTp = true; ei = f; break; } if (f === 192) xp = br[4]; }
        const exTs = kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
        return { r: ((xp - ePx) / ePx) * 100 - cf * 100 - (isTp ? (gap > 0 ? 0.45 : 0.09) : (gap > 0 ? 0.50 : 0.12)), exitTs: exTs };
      };
      const curFl = flushAt(ts), hi = Math.max(...slc.slice(-6).map(c=>c.high)), lo = Math.min(...slc.slice(-6).map(c=>c.low));
      caps.push({ sym, ts, code: 'CAP', chg, btcRel: chg - btcChg, qv, fundBps, vr, closePos: hi > lo ? (cl - lo) / (hi - lo) : 0.5, fl: curFl, dFl6: curFl - flushAt(ts - 6 * HOUR_MS), dFl12: curFl - flushAt(ts - 12 * HOUR_MS), g0: evC(0), g10: evC(10), g20: evC(20) });
    }
  }
  return { caps, fsWide };
}

const [d21, dH1, dNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  loadH1_25(),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'))
]);

console.log('=== P24: `d(flushRate)/dt` INSIDE `flushRate >= 50%` (12h-DEDUPED) ===');
for (const [nm, { caps }] of [['2021-2024', d21], ['H1 2025', dH1], ['UNSEEN 223', dNew]]) {
  const f = dedup(caps).filter((c) => c.fl >= 50);
  const exp6 = f.filter(c=>c.dFl6 > 0), exh6 = f.filter(c=>c.dFl6 <= 0);
  const exp12 = f.filter(c=>c.dFl12 > 0), exh12 = f.filter(c=>c.dFl12 <= 0);
  console.log(`  ${nm.padEnd(10)} (n=${String(f.length).padStart(4)}) | 6h exp:${mean(exp6.map(x=>x.g0.r)).toFixed(2)}%(n${exp6.length}) vs exh<=0:${mean(exh6.map(x=>x.g0.r)).toFixed(2)}%(n${exh6.length}) | 12h exp:${mean(exp12.map(x=>x.g0.r)).toFixed(2)}%(n${exp12.length}) vs exh<=0:${mean(exh12.map(x=>x.g0.r)).toFixed(2)}%(n${exh12.length})`);
}

console.log('\n=== P25: `CAP` COIN-SELECTION SIGNALS INSIDE `flushRate >= 50%` (SPEARMAN ρ_S) ===');
for (const [lbl, fk] of [['qv24', 'qv'], ['chg24h', 'chg'], ['btcRel', 'btcRel'], ['fundBps', 'fundBps'], ['volSurge', 'vr'], ['closePos (wick abs)', 'closePos']]) {
  const r21 = sp(dedup(d21.caps).filter(c=>c.fl>=50).map(c=>c[fk]), dedup(d21.caps).filter(c=>c.fl>=50).map(c=>c.g0.r));
  const rH1 = sp(dedup(dH1.caps).filter(c=>c.fl>=50).map(c=>c[fk]), dedup(dH1.caps).filter(c=>c.fl>=50).map(c=>c.g0.r));
  const rNw = sp(dedup(dNew.caps).filter(c=>c.fl>=50).map(c=>c[fk]), dedup(dNew.caps).filter(c=>c.fl>=50).map(c=>c.g0.r));
  const same = r21.rho * rH1.rho > 0 && rH1.rho * rNw.rho > 0 && Math.min(Math.abs(r21.rho), Math.abs(rH1.rho), Math.abs(rNw.rho)) >= 0.05;
  console.log(`  ${lbl.padEnd(22)} | 21-24:${r21.rho>=0?'+':''}${r21.rho.toFixed(3)} | H1_25:${rH1.rho>=0?'+':''}${rH1.rho.toFixed(3)} | New223:${rNw.rho>=0?'+':''}${rNw.rho.toFixed(3)}${same ? ' ★3/3' : ''}`);
}

console.log('\n=== P26: `FS_WIDE` (NO `stateMachine` VETO! RAW `chg24h >= +15% & fundBps <= X`, 24h-DEDUPED) ===');
for (const [lbl, fn] of [
  ['chg>=15, f<=-1bp',      (x) => x.chg >= 15 && x.fundBps <= -1],
  ['chg>=15, f<=-3bp',      (x) => x.chg >= 15 && x.fundBps <= -3],
  ['chg>=15, f<=-5bp',      (x) => x.chg >= 15 && x.fundBps <= -5],
  ['chg>=20, f<=-5bp',      (x) => x.chg >= 20 && x.fundBps <= -5],
  ['chg>=20, f<=-10bp',     (x) => x.chg >= 20 && x.fundBps <= -10],
  ['chg>=20, f<=-5, offH>=2%', (x) => x.chg >= 20 && x.fundBps <= -5 && x.offHi >= 2],
  ['chg>=25, f<=-3, offH>=2%', (x) => x.chg >= 25 && x.fundBps <= -3 && x.offHi >= 2]
]) {
  const row = [['21-24', d21], ['H1_25', dH1], ['New223', dNew]].map(([nm, { fsWide }]) => {
    const s = dedup(fsWide.filter(fn), 24 * HOUR_MS);
    const m = mean(s.map(x=>x.g0.r)), wr = s.length ? s.filter(x=>x.g0.r>0).length / s.length * 100 : 0, mg = mean(s.map(x=>x.g20.r));
    return `${nm}:${m>=0?'+':''}${m.toFixed(1)}%(WR${wr.toFixed(0)}%,G20:${mg.toFixed(1)}%,n${s.length})`;
  }).join(' | ');
  console.log(`  ${lbl.padEnd(25)} | ${row}`);
}
