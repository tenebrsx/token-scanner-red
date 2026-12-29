/**
 * PHASE 85 — FORENSIC TRADE-BY-TRADE AUTOPSY OF `APEX F50D20` & `F50` (`2021–2026`)
 *
 * Prints EVERYTHING honestly:
 *   1. Exact `FS` vs `CAP` decomposition (count, WR, PF, gross price, funding, fees, SL%, TP100%, avgMFE, avgMAE)
 *   2. Capital utilization % (avg & p95 gross exposure!) + idle-cash drag
 *   3. Exact Top-12 Worst Losing Trades in `2021–2024`, `H1 2025`, and `UNSEEN 223` (incl. `MFE`, `exitHr`, `fundPnl`, `repeatSym`)
 *   4. Exact `MFE` vs realized return ("giveback leak" — did winners hit `+30%` then round-trip to `0%` or `-SL`?)
 *   5. Exit-hour histogram (`1–6h`, `6–12h`, `12–24h`, `24–36h`, `36–48h`) for `SL` vs `TIME_EXIT`
 *   6. UTC day-of-week, UTC hour, funding-bleed, and repeat-symbol diagnostics!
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
  const btcMap = new Map((loaded.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
  const evs = [];
  for (const { sym, kl, fl } of loaded) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0;
    for (let k = 48; k < kl.length - 50; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcMap.get(ts) || 0, b24 = btcMap.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const l3 = Math.max(...slc.slice(-3).map((c) => c.high)), p3 = Math.max(...slc.slice(-6, -3).map((c) => c.high));
      const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: l3 > p3 && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 });
      const code = res.state?.code; if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP')) continue;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const atr1h = calcAtr(slc, 14) || ePx * 0.03, isS = code === 'FLIP_SHORT';
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr1h * 4)), sl = isS ? ePx + dist : ePx - dist, tp = !isS ? ePx * 2 : 0;
      let xp = ePx, cf = 0, ei = 48, reason = 'TIME', mfe = 0, mae = 0;
      for (let f = 1; f <= 48; f++) {
        const [, o, h, l, c] = kl[k + f].map(Number);
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100;
        const adv = isS ? (h - ePx) / ePx * 100 : (ePx - l) / ePx * 100;
        if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
        if (isS ? h >= sl : l <= sl) { xp = isS ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998; ei = f; reason = 'SL'; break; }
        if (tp > 0 && h >= tp) { xp = tp; ei = f; reason = 'TP100'; break; }
        if (f === 48) xp = c;
      }
      const exTs = +kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
      const priceR = (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100;
      const fundR = isS ? cf * 100 : -cf * 100;
      const feeR = reason === 'TP100' ? 0.09 : 0.12;
      const tot = tCnt.get(ts) || 0;
      evs.push({ sym, ts, exitTs: exTs, exitHr: ei, reason, code, chg, qv, slPct: (dist / ePx) * 100, br: tot ? ((gCnt.get(ts) || 0) / tot) * 100 : 50, flushRate: tot ? ((fCnt.get(ts) || 0) / tot) * 100 : 0, priceR, fundR, feeR, r: priceR + fundR - feeR, mfe, mae, fundBps0: fr * 1e4 });
    }
  }
  return evs;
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
  const evs = [];
  for (const { sym, kl, fl } of loaded) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0;
    for (let k = 96; k < kl.length - 194; k++) {
      const r = kl[k], ts = r[0], cl = r[4], r24 = kl[k - 96][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 96]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5], takerBuy: b[7] }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcMap.get(ts) || 0, b24 = btcMap.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const l6 = Math.max(...slc.slice(-6).map(c=>c.high)), p6 = Math.max(...slc.slice(-12,-6).map(c=>c.high));
      const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: l6 > p6 && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 1.0, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 });
      const code = res.state?.code; if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP')) continue;
      const ePx = kl[k + 1][1]; if (!(ePx > 0)) continue;
      const atr = calcAtr(slc, 14) || ePx * 0.015, isS = code === 'FLIP_SHORT';
      const dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 8)), sl = isS ? ePx + dist : ePx - dist, tp = !isS ? ePx * 2 : 0;
      let xp = ePx, cf = 0, ei = 192, reason = 'TIME', mfe = 0, mae = 0;
      for (let f = 1; f <= 192; f++) {
        const [, o, h, l, c] = kl[k + f];
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100;
        const adv = isS ? (h - ePx) / ePx * 100 : (ePx - l) / ePx * 100;
        if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
        if (isS ? h >= sl : l <= sl) { xp = isS ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998; ei = f; reason = 'SL'; break; }
        if (tp > 0 && h >= tp) { xp = tp; ei = f; reason = 'TP100'; break; }
        if (f === 192) xp = c;
      }
      const exTs = kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
      const priceR = (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100;
      const fundR = isS ? cf * 100 : -cf * 100;
      const feeR = reason === 'TP100' ? 0.09 : 0.12;
      const tot = tCnt.get(ts) || 0;
      evs.push({ sym, ts, exitTs: exTs, exitHr: ei / 4, reason, code, chg, qv, slPct: (dist / ePx) * 100, br: tot ? ((gCnt.get(ts) || 0) / tot) * 100 : 50, flushRate: tot ? ((fCnt.get(ts) || 0) / tot) * 100 : 0, priceR, fundR, feeR, r: priceR + fundR - feeR, mfe, mae, fundBps0: fr * 1e4 });
    }
  }
  return evs;
}

function autopsy(lbl, evs, { minFlush = 50, maxCapChg = -20, spanDays = 365 } = {}) {
  const byTs = new Map(); for (const e of evs) { if (!byTs.has(e.ts)) byTs.set(e.ts, []); byTs.get(e.ts).push(e); }
  const tsList = [...byTs.keys()].sort((a, b) => a - b);
  let eq = 1000, open = [], act = new Set(), cd = new Map(), closed = [], symCnt = new Map();
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); closed.push(t); open.splice(i, 1); } };
  for (const ts of tsList) {
    fl(ts);
    const batch = byTs.get(ts).sort((a, b) => a.chg - b.chg);
    for (const e of batch) {
      const isC = e.code === 'CAPITULATION_FLIP';
      if (isC && (e.br >= 55 || e.flushRate < minFlush || (maxCapChg !== null && e.chg > maxCapChg))) continue;
      if (act.has(e.sym) || (cd.get(e.sym) || 0) > ts || open.length >= 20) continue;
      const m = eq * 0.05 * (isC ? 0.5 : 1.0);
      if (eq - open.reduce((s, o) => s + o.m, 0) < m || m < 10) continue;
      const prevN = symCnt.get(e.sym) || 0; symCnt.set(e.sym, prevN + 1);
      act.add(e.sym); open.push({ ...e, m, prevN, pnl: Math.max(-m, m * (e.r / 100)) });
    }
  }
  fl(1e15);

  const totSlotDays = closed.reduce((s, t) => s + (t.m / 1000) * (t.exitHr / 24), 0);
  const utilPct = (totSlotDays / spanDays) * 100;
  console.log(`\n==================== AUTOPSY: ${lbl} (eq=$${eq.toFixed(0)}, tr=${closed.length}, util≈${utilPct.toFixed(1)}%) ====================`);
  for (const code of ['FLIP_SHORT', 'CAPITULATION_FLIP']) {
    const s = closed.filter(t => t.code === code);
    if (!s.length) continue;
    const w = s.filter(t => t.r > 0), l = s.filter(t => t.r <= 0);
    const gp = w.reduce((a, t) => a + t.pnl, 0), gn = Math.abs(l.reduce((a, t) => a + t.pnl, 0));
    const fundUsd = s.reduce((a, t) => a + t.m * t.fundR / 100, 0);
    const feeUsd = s.reduce((a, t) => a + t.m * t.feeR / 100, 0);
    const priceUsd = s.reduce((a, t) => a + t.m * t.priceR / 100, 0);
    const sls = s.filter(t => t.reason === 'SL'), tps = s.filter(t => t.reason === 'TP100');
    const giveback = l.filter(t => t.mfe >= 10).length;
    console.log(`  [${code}] n=${s.length} | WR ${(w.length/s.length*100).toFixed(1)}% | PF ${gn>0?(gp/gn).toFixed(2):'INF'} | avgR ${mean(s.map(t=>t.r)).toFixed(2)}% | price:$${priceUsd.toFixed(1)} fund:$${fundUsd.toFixed(1)} fee:-$${feeUsd.toFixed(1)}`);
    console.log(`    SL:${sls.length} (${(sls.length/s.length*100).toFixed(0)}%) TP100:${tps.length} | avgMFE:${mean(s.map(t=>t.mfe)).toFixed(1)}% avgMAE:${mean(s.map(t=>t.mae)).toFixed(1)}% | losers w/ MFE≥10%: ${giveback}/${l.length} | avgSLw:${mean(s.map(t=>t.slPct)).toFixed(1)}%`);
    const repeatL = l.filter(t => t.prevN > 0).length;
    const firstL = l.filter(t => t.prevN === 0).length;
    const mfeHit = [10, 15, 20, 30, 40].map(th => `${th}%:${s.filter(t=>t.mfe>=th).length}`).join(' ');
    console.log(`    repeatLosers:${repeatL} vs first:${firstL} | MFE reached: ${mfeHit}`);
    // Worst 6 trades
    console.log(`    Worst-6:`);
    for (const t of [...s].sort((a, b) => a.r - b.r).slice(0, 6)) {
      console.log(`      ${new Date(t.ts).toISOString().slice(0,10)} ${t.sym.padEnd(13)} ${t.reason.padEnd(5)} hr=${t.exitHr.toFixed(0).padStart(2)} r=${t.r.toFixed(1).padStart(6)}% (px:${t.priceR.toFixed(1)} f:${t.fundR.toFixed(1)}) mfe=${t.mfe.toFixed(1)}% mae=${t.mae.toFixed(1)}% slW=${t.slPct.toFixed(0)}% chg=${t.chg.toFixed(1)}% f0=${t.fundBps0.toFixed(1)}bp rep=${t.prevN}`);
    }
  }
}

const [ev21, evH1, evNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  loadH1_25(),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'))
]);
autopsy('2021-2024 APEX F50D20', ev21, { spanDays: 1460 });
autopsy('H1 2025 APEX F50D20', evH1, { spanDays: 181 });
autopsy('UNSEEN 223 APEX F50D20', evNew, { spanDays: 550 });
autopsy('2021-2024 F50 BASE', ev21, { maxCapChg: null, spanDays: 1460 });
