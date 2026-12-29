/**
 * PHASE 80 — PUSH `P18` (`flushRate` = % UNIVERSE `<= -8%`!) & `P19` (`ouB`) TO THE LIMIT!
 *
 * Tests `flushRate` (`0..15 / 15..30 / 30..50 / 50..70 / >=70%`), `ouB` independence vs `chg24h`/`flushRate`,
 * AND **`SAFE_20S_C5` + `flushRate` dynamic sizing** (`<= 1.0x` strict gross!) across ALL 3 full datasets:
 *   1. `BLIND 2021–2024` (`387` coins, `4` years incl. `2022` Luna/FTX!)
 *   2. `BLIND H1 2025`   (`155` coins, `15m` + `20,352` `BTCUSDT` bars!)
 *   3. `UNSEEN 223`      (`223` brand-new `2025–2026` listings!)
 * under `G0`, `G10`, AND `G20` (`GAP+20%`!)!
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
function calcOuB(slice) { const lp = slice.map((c) => Math.log(Math.max(1e-12, c.close))); const x = lp.slice(0, -1), y = lp.slice(1).map((v, i) => v - x[i]); const mx = mean(x), my = mean(y); let num = 0, den = 0; for (let i = 0; i < x.length; i++) { num += (x[i] - mx) * (y[i] - my); den += (x[i] - mx) ** 2; } return den > 1e-12 ? num / den : NaN; }
function ranks(arr) { const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]); const r = new Float64Array(arr.length); for (let i = 0; i < idx.length; ) { let j = i; while (j < idx.length && idx[j][0] === idx[i][0]) j++; const avg = 0.5 * (i + j - 1); for (let k = i; k < j; k++) r[idx[k][1]] = avg; i = j; } return r; }
function sp(xs, ys) { const v = []; for (let i = 0; i < xs.length; i++) if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) v.push([xs[i], ys[i]]); if (v.length < 20) return 0; const rx = ranks(v.map(a=>a[0])), ry = ranks(v.map(a=>a[1])); const mx = mean([...rx]), my = mean([...ry]); let num = 0, dx = 0, dy = 0; for (let i = 0; i < rx.length; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; } return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0; }
function dedup(evs) { const last = new Map(), out = []; for (const e of [...evs].sort((a, b) => a.ts - b.ts)) { const k = `${e.code}:${e.sym}`; if (e.ts - (last.get(k) || 0) < 12 * HOUR_MS) continue; last.set(k, e.ts); out.push(e); } return out; }

async function load1h(kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const gCnt = new Map(), fCnt = new Map(), tCnt = new Map(), loaded = [];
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
      const evG = (gap) => {
        let xp = ePx, cf = 0, ei = 48, isTp = false;
        for (let f = 1; f <= 48; f++) { const br = kl[k + f]; if (isS ? +br[2] >= sl : +br[3] <= sl) { xp = (isS ? Math.max(sl, +br[1]) * (1 + (gap > 0 ? 0.5 + gap : 0.2) / 100) : Math.min(sl, +br[1]) * (1 - (gap > 0 ? 0.5 + gap : 0.2) / 100)); ei = f; break; } if (tp > 0 && +br[2] >= tp) { xp = tp; isTp = true; ei = f; break; } if (f === 48) xp = +br[4]; }
        const exTs = +kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
        return { r: (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf * 100 : -cf * 100) - (isTp ? (gap > 0 ? 0.45 : 0.09) : (gap > 0 ? 0.50 : 0.12)), exitTs: exTs };
      };
      const tot = tCnt.get(ts) || 0;
      evs.push({ sym, ts, code, chg24h: chg, br: tot ? ((gCnt.get(ts) || 0) / tot) * 100 : 50, flushRate: tot ? ((fCnt.get(ts) || 0) / tot) * 100 : 0, ouB: calcOuB(slc), g0: evG(0), g10: evG(10), g20: evG(20) });
    }
  }
  evs.sort((a, b) => a.ts - b.ts);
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
  const gCnt = new Map(), fCnt = new Map(), tCnt = new Map(), loaded = [];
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
      const evG = (gap) => {
        let xp = ePx, cf = 0, ei = 192, isTp = false;
        for (let f = 1; f <= 192; f++) { const br = kl[k + f]; if (isS ? br[2] >= sl : br[3] <= sl) { xp = (isS ? Math.max(sl, br[1]) * (1 + (gap > 0 ? 0.5 + gap : 0.2) / 100) : Math.min(sl, br[1]) * (1 - (gap > 0 ? 0.5 + gap : 0.2) / 100)); ei = f; break; } if (tp > 0 && br[2] >= tp) { xp = tp; isTp = true; ei = f; break; } if (f === 192) xp = br[4]; }
        const exTs = kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
        return { r: (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf * 100 : -cf * 100) - (isTp ? (gap > 0 ? 0.45 : 0.09) : (gap > 0 ? 0.50 : 0.12)), exitTs: exTs };
      };
      const tot = tCnt.get(ts) || 0;
      evs.push({ sym, ts, code, chg24h: chg, br: tot ? ((gCnt.get(ts) || 0) / tot) * 100 : 50, flushRate: tot ? ((fCnt.get(ts) || 0) / tot) * 100 : 0, ouB: calcOuB(slc), g0: evG(0), g10: evG(10), g20: evG(20) });
    }
  }
  evs.sort((a, b) => a.ts - b.ts);
  return evs;
}

const [ev21, evH1, evNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  loadH1_25(),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'))
]);

console.log('=== 1. `CAP` BY `flushRate` (% UNIVERSE <= -8%, 12h-DEDUPED) ===');
const FB = [[0, 15], [15, 30], [30, 50], [50, 70], [70, 101]];
for (const [nm, arr] of [['2021-2024', ev21], ['H1 2025', evH1], ['UNSEEN 223', evNew]]) {
  const c = dedup(arr).filter((e) => e.code === 'CAPITULATION_FLIP');
  const line = FB.map(([lo, hi]) => { const s = c.filter((e) => e.flushRate >= lo && e.flushRate < hi); return `[${lo}-${hi}):${s.length ? `${mean(s.map(x=>x.g0.r)).toFixed(1)}%(n${s.length})` : '-'}`; }).join(' | ');
  console.log(`  ${nm.padEnd(10)} | ${line}`);
}

console.log('\n=== 2. `ouB` COLLINEARITY CHECK (`CAP` `br < 30%`, 12h-DEDUPED) ===');
for (const [nm, arr] of [['2021-2024', ev21], ['H1 2025', evH1], ['UNSEEN 223', evNew]]) {
  const c = dedup(arr).filter((e) => e.code === 'CAPITULATION_FLIP' && e.br < 30);
  console.log(`  ${nm.padEnd(10)} | sp(ouB,r)=${sp(c.map(e=>e.ouB),c.map(e=>e.g0.r)).toFixed(3)} | sp(ouB,chg24)=${sp(c.map(e=>e.ouB),c.map(e=>e.chg24h)).toFixed(3)} | sp(ouB,flush)=${sp(c.map(e=>e.ouB),c.map(e=>e.flushRate)).toFixed(3)} | sp(flush,r)=${sp(c.map(e=>e.flushRate),c.map(e=>e.g0.r)).toFixed(3)} | sp(flush,br)=${sp(c.map(e=>e.flushRate),c.map(e=>e.br)).toFixed(3)}`);
}

function run(evs, mode, gk) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), trs = 0;
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (d >= 15) brk = true; else if (d <= 7.5) brk = false; cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); trs++; open.splice(i, 1); } };
  for (const e of evs) {
    fl(e.ts);
    const isC = e.code === 'CAPITULATION_FLIP';
    if (isC && e.br >= 55) continue;
    if (isC && mode.minFlush && e.flushRate < mode.minFlush) continue;
    if (act.has(e.sym) || (cd.get(e.sym) || 0) > e.ts || open.length >= 20) continue;
    let cw = mode.capWt ?? 0.5;
    if (isC && mode.flushScale) cw = e.flushRate >= 50 ? 1.0 : (e.flushRate >= 30 ? 0.5 : 0.25);
    if (isC && mode.flushBoost) cw = e.flushRate >= 60 ? 1.0 : 0.5;
    if (isC && mode.flushTier) cw = e.flushRate >= 50 ? 1.0 : 0.5;
    if (isC && mode.flushOnly) cw = e.flushRate >= 50 ? 1.0 : (e.flushRate >= 25 ? 0.5 : 0.0);
    if (isC && cw <= 0) continue;
    const rawM = eq * 0.05 * (isC ? cw : 1.0) * (brk ? 0.5 : 1.0);
    const u = open.reduce((s, o) => s + o.m, 0);
    if (eq - u < rawM || rawM < 10) continue;
    const o = e[gk];
    act.add(e.sym); open.push({ sym: e.sym, exitTs: o.exitTs, m: rawM, pnl: Math.max(-rawM, rawM * (o.r / 100)) });
  }
  fl(1e15);
  return { eq, dd, trs };
}

console.log('\n=== 3. `SAFE_20S_C5` + `P18 flushRate` DYNAMIC SIZING (`<= 1.0x` STRICT!) ===');
const MODES = [
  ['BASE SAFE_20S_C5 (CAP 0.5x)',   { capWt: 0.5 }],
  ['FLUSH_TIER (>=50→1x, <50→.5x)', { flushTier: true }],
  ['FLUSH_BOOST (>=60→1x, <60→.5)', { flushBoost: true }],
  ['FLUSH_SCALE (.25/.50/1.0)',     { flushScale: true }],
  ['FLUSH_ONLY (>=50→1x,25→.5,<25→0)', { flushOnly: true }],
  ['SKIP flush < 25%',              { capWt: 0.5, minFlush: 25 }],
  ['SKIP flush < 35%',              { capWt: 0.5, minFlush: 35 }],
  ['SKIP flush < 50%',              { capWt: 0.5, minFlush: 50 }]
];
console.log(`${'Mode'.padEnd(33)} | ${'21-24 G0/G10/G20 (DD)'.padEnd(23)} | ${'H1_25 G0/G10/G20 (DD)'.padEnd(23)} | New223 G0/G10/G20 (DD)`);
for (const [nm, m] of MODES) {
  const a0 = run(ev21, m, 'g0'), a10 = run(ev21, m, 'g10'), a20 = run(ev21, m, 'g20');
  const h0 = run(evH1, m, 'g0'), h10 = run(evH1, m, 'g10'), h20 = run(evH1, m, 'g20');
  const n0 = run(evNew, m, 'g0'), n10 = run(evNew, m, 'g10'), n20 = run(evNew, m, 'g20');
  console.log(`${nm.padEnd(33)} | $${a0.eq.toFixed(0).padStart(4)}/$${a10.eq.toFixed(0).padStart(3)}/$${a20.eq.toFixed(0).padStart(3)} (${a0.dd.toFixed(0).padStart(2)}%) | $${h0.eq.toFixed(0).padStart(4)}/$${h10.eq.toFixed(0).padStart(3)}/$${h20.eq.toFixed(0).padStart(3)} (${h0.dd.toFixed(0).padStart(2)}%) | $${n0.eq.toFixed(0).padStart(4)}/$${n10.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)} (${n0.dd.toFixed(0).padStart(2)}%)`);
}
