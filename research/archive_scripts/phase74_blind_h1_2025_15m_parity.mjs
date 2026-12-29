/**
 * PHASE 74 — BLIND `H1 2025` (`Q1+Q2 2025`, `15m` + `funding` ZIPS, 100% UNSEEN!)
 *
 * Bridges the final gap between `archive_2021_2024_1h` and `18M (2025-07..2026-12)`
 * to produce an UNBROKEN 6-YEAR (`2021–2026`) verification timeline!
 * Zero network calls — reads strictly local `blind_q1_2025/zips` + `blind_q2_2025/zips`.
 *
 * Tests `PRO_10S`, `SL8_10S`, `PHYS_10S`, `SAFE_7Y` (`SL8, br<55, max3C/d, DD-Brk 15/7.5`),
 * `SAFE_CAP5` (`SL8, br<55, CAP.5, DD-Brk`), `FS_ONLY`, PLUS `FS` `0.0 bp` cliff & `CAP` breadth!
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
const ZIPS = [
  { dir: path.join(CACHE, 'blind_q1_2025', 'zips'), months: ['2025-01', '2025-02', '2025-03'] },
  { dir: path.join(CACHE, 'blind_q2_2025', 'zips'), months: ['2025-04', '2025-05', '2025-06'] }
];
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, BAR_MS = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

async function unzipCsv(fp) {
  try {
    const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } catch { return null; }
}

function parseKlineCsv(csv) {
  const out = [];
  if (!csv) return out;
  for (const line of csv.split('\n')) {
    if (!line || line.startsWith('open_time')) continue;
    const p = line.split(',');
    const ts = Number(p[0]); if (!Number.isFinite(ts) || ts <= 0) continue;
    const o = +p[1], h = +p[2], l = +p[3], c = +p[4], v = +p[5], qv = +p[7], tb = +p[9];
    if (c > 0) out.push([ts, o, h, l, c, v || 0, qv || (v * c) || 0, tb || 0]);
  }
  return out;
}

function parseFundCsv(csv) {
  const out = [];
  if (!csv) return out;
  for (const line of csv.split('\n')) {
    if (!line || line.startsWith('calc_time')) continue;
    const p = line.split(',');
    const t = Number(p[0]), r = Number(p[2]);
    if (Number.isFinite(t) && t > 0 && Number.isFinite(r)) out.push({ t, r });
  }
  return out;
}

function calcAtr(bars, n = 14) {
  const s = [];
  for (let i = Math.max(1, bars.length - n); i < bars.length; i++) {
    const c = bars[i], p = bars[i - 1];
    s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  return s.length ? mean(s) : 0;
}

// Discover local symbols having BOTH 15m and fund zips
const symMonths = new Map();
for (const { dir, months } of ZIPS) {
  const files = await fs.readdir(dir);
  const fSet = new Set(files);
  for (const f of files) {
    const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f);
    if (!m) continue;
    const [, sym, mo] = m;
    if (!months.includes(mo) || isExcludedResMomSymbol(sym)) continue;
    if (!fSet.has(`${sym}-fund-${mo}.zip`)) continue;
    if (!symMonths.has(sym)) symMonths.set(sym, []);
    symMonths.get(sym).push({ dir, mo });
  }
}
const syms = [...symMonths.keys()].filter((s) => symMonths.get(s).length >= 3).sort();
console.log(`Loaded ${syms.length} local H1 2025 symbols (>=3 mo w/ 15m+fund zips)`);

const gCnt = new Map(), tCnt = new Map();
const loaded = [];
for (let i = 0; i < syms.length; i += 12) {
  const chunk = await Promise.all(syms.slice(i, i + 12).map(async (sym) => {
    const parts = symMonths.get(sym).sort((a, b) => a.mo.localeCompare(b.mo));
    let kl = [], fl = [];
    for (const { dir, mo } of parts) {
      const [kc, fc] = await Promise.all([
        unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)),
        unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))
      ]);
      kl.push(...parseKlineCsv(kc));
      fl.push(...parseFundCsv(fc));
    }
    kl.sort((a, b) => a[0] - b[0]);
    fl.sort((a, b) => a.t - b.t);
    if (kl.length < 300) return null;
    for (let k = 96; k < kl.length; k++) {
      const ts = kl[k][0];
      tCnt.set(ts, (tCnt.get(ts) || 0) + 1);
      if (kl[k][4] > kl[k - 96][4]) gCnt.set(ts, (gCnt.get(ts) || 0) + 1);
    }
    return { sym, kl, fl };
  }));
  for (const c of chunk) if (c) loaded.push(c);
}
const btcFiles = (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort();
const btcArr = [];
for (const bf of btcFiles) btcArr.push(...parseKlineCsv(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf))));
const btcMap = new Map(btcArr.map((r) => [r[0], r[4]]));
console.log(`Parsed ${loaded.length} symbols (BTC bars=${btcArr.length})`);

const evs = [], fsAll = [], capAll = [];
for (const { sym, kl, fl } of loaded) {
  const qvPref = new Float64Array(kl.length + 1);
  for (let k = 0; k < kl.length; k++) qvPref[k + 1] = qvPref[k] + kl[k][6];
  let fi = 0;
  for (let k = 96; k < kl.length - 194; k++) {
    const r = kl[k], ts = r[0], cl = r[4], r24 = kl[k - 96][4];
    if (!(cl > 0 && r24 > 0)) continue;
    const chg24h = ((cl - r24) / r24) * 100;
    const qv24 = qvPref[k + 1] - qvPref[k + 1 - 96];
    if (Math.abs(chg24h) < 8 || qv24 < 5_000_000) continue;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
    const fundRate = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
    const slice = [];
    for (let j = k - 48; j <= k; j++) {
      const b = kl[j];
      slice.push({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5], takerBuy: b[7] });
    }
    const cvd = computeCandleCVDProxy(slice, 10).normalizedSlope;
    const bn = btcMap.get(ts) || 0, b24 = btcMap.get(ts - DAY_MS) || 0;
    const rv = slice.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slice.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2;
    const vr = pv > 0 ? (rv - pv) / pv : 0;
    const l6 = Math.max(...slice.slice(-6).map((c) => c.high)), p6 = Math.max(...slice.slice(-12, -6).map((c) => c.high));
    const res = evaluateToken({
      symbol: sym, exchange: 'BT', price: cl, change24hPct: chg24h, quoteVolume24h: qv24,
      candles: slice, fundingRate: fundRate, oiChangePct: 0,
      oiDivergenceBearish: l6 > p6 && vr < -0.15,
      spotCvdSlope: cvd, perpCvdSlope: cvd,
      liqFlushDetected: chg24h <= -14 && vr > 1.0,
      hasOnChainData: false, btcRelativeStrengthPct: chg24h - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0),
      pumpAgeLegs: chg24h > 55 ? 3 : chg24h > 25 ? 2 : 1
    });
    const code = res.state?.code;
    if (code !== 'FLIP_SHORT' && code !== 'CAPITULATION_FLIP') continue;
    const ePx = kl[k + 1][1]; if (!(ePx > 0)) continue;
    const atr = calcAtr(slice, 14) || ePx * 0.015;
    const tot = tCnt.get(ts) || 0, breadth = tot ? ((gCnt.get(ts) || 0) / tot) * 100 : 50;
    const isS = code === 'FLIP_SHORT';
    const eval48 = (slA, slC, gap = 0) => {
      const d = Math.min(ePx * slC, Math.max(ePx * 0.02, atr * slA));
      const sl = isS ? ePx + d : ePx - d, tp = !isS ? ePx * 2.0 : 0;
      let xp = ePx, cf = 0, ei = 191, isTp = false;
      const path = [];
      for (let f = 1; f <= 192; f++) {
        const br = kl[k + f], [, o, h, l, c] = br;
        if (isS ? h >= sl : l <= sl) {
          xp = isS ? Math.max(sl, o) * (1 + (0.20 + gap) / 100) : Math.min(sl, o) * (1 - (0.20 + gap) / 100);
          ei = f; const exTs = br[0];
          for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
          const rn = (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf * 100 : -cf * 100) - (gap ? 0.5 : 0.12);
          path.push({ c: rn, w: rn }); return { r: rn, exitTs: exTs, path };
        }
        if (tp > 0 && h >= tp) {
          ei = f; const exTs = br[0];
          for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
          const rn = 100 - cf * 100 - (gap ? 0.45 : 0.09);
          path.push({ c: rn, w: rn }); return { r: rn, exitTs: exTs, path };
        }
        let cfNow = 0; for (let q = fi + 1; q < fl.length && fl[q].t <= br[0]; q++) if (fl[q].t > ts) cfNow += fl[q].r;
        const fA = isS ? cfNow * 100 : -cfNow * 100, fe = gap ? 0.25 : 0.06;
        path.push({ c: (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100 + fA - fe, w: (isS ? (ePx - h) / ePx : (l - ePx) / ePx) * 100 + fA - fe });
        if (f === 192) { xp = c; ei = f; cf = cfNow; }
      }
      const exTs = kl[k + ei][0];
      return { r: (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf * 100 : -cf * 100) - (gap ? 0.5 : 0.12), exitTs: exTs, path };
    };
    const o8 = eval48(8, 0.50);
    if (isS) fsAll.push({ fundBps: fundRate * 1e4, atrPct: (atr / ePx) * 100, r: o8.r });
    else capAll.push({ breadth, r: o8.r });
    if (isS && !(fundRate < 0)) continue;
    evs.push({ sym, ts, qtr: ts < Date.UTC(2025, 3, 1) ? 'Q1_25' : 'Q2_25', code, atrPct: (atr / ePx) * 100, breadth, o6: eval48(6, 0.35), o6g: eval48(6, 0.35, 10), o6g20: eval48(6, 0.35, 20), o8, o8g: eval48(8, 0.50, 10), o8g20: eval48(8, 0.50, 20) });
  }
}
evs.sort((a, b) => a.ts - b.ts);
console.log(`\nEvents: ${evs.length} (FS<0=${evs.filter(e=>e.code==='FLIP_SHORT').length}, CAP=${evs.filter(e=>e.code==='CAPITULATION_FLIP').length})`);

console.log('\n=== 1. BLIND `H1 2025` (`15m`) FACTOR CHECKS ===');
for (const [nm, sub] of [
  ['FS fund < 0 bp', fsAll.filter((x) => x.fundBps < 0)],
  ['FS fund >= 0 bp', fsAll.filter((x) => x.fundBps >= 0)],
  ['FS<0 atr < 2%', fsAll.filter((x) => x.fundBps < 0 && x.atrPct < 2)],
  ['FS<0 atr >= 2%', fsAll.filter((x) => x.fundBps < 0 && x.atrPct >= 2)],
  ['CAP br < 30%', capAll.filter((x) => x.breadth < 30)],
  ['CAP br 30..55%', capAll.filter((x) => x.breadth >= 30 && x.breadth < 55)],
  ['CAP br >= 55%', capAll.filter((x) => x.breadth >= 55)]
]) {
  if (!sub.length) continue;
  const m = mean(sub.map((x) => x.r)), wr = (sub.filter((x) => x.r > 0).length / sub.length) * 100;
  console.log(`  ${nm.padEnd(18)} | n=${String(sub.length).padStart(4)} | avg ${m >= 0 ? '+' : ''}${m.toFixed(2)}% | WR ${wr.toFixed(0)}%`);
}

const T0 = Date.UTC(2025, 0, 1), T1 = Date.UTC(2025, 6, 1), N_DAYS = 181;
console.log('\n=== 2. BLIND `H1 2025` (`15m` EXACT MTM, `<=1.0x`) ===');
const CFGS = [
  ['PRO_10S  G0',      { maxOpen: 10, pctEq: 0.10, slKey: 'o6', skipBr: 0, maxCapDay: 0, brkHigh: 0 }],
  ['PRO_10S  G10/G20', { maxOpen: 10, pctEq: 0.10, slKey: 'o6g20', skipBr: 0, maxCapDay: 0, brkHigh: 0 }],
  ['PHYS_10S G0',      { maxOpen: 10, pctEq: 0.10, slKey: 'o6', phys: true, skipBr: 0, maxCapDay: 0, brkHigh: 0 }],
  ['PHYS_10S G10',     { maxOpen: 10, pctEq: 0.10, slKey: 'o6g', phys: true, skipBr: 0, maxCapDay: 0, brkHigh: 0 }],
  ['PHYS_10S G20',     { maxOpen: 10, pctEq: 0.10, slKey: 'o6g20', phys: true, skipBr: 0, maxCapDay: 0, brkHigh: 0 }],
  ['SAFE_7Y  G0',      { maxOpen: 10, pctEq: 0.10, slKey: 'o8', skipBr: 55, maxCapDay: 3, brkHigh: 15, brkLow: 7.5 }],
  ['SAFE_7Y  G10',     { maxOpen: 10, pctEq: 0.10, slKey: 'o8g', skipBr: 55, maxCapDay: 3, brkHigh: 15, brkLow: 7.5 }],
  ['SAFE_7Y  G20',     { maxOpen: 10, pctEq: 0.10, slKey: 'o8g20', skipBr: 55, maxCapDay: 3, brkHigh: 15, brkLow: 7.5 }],
  ['SAFE_CAP5 G0',     { maxOpen: 10, pctEq: 0.10, slKey: 'o8', skipBr: 55, maxCapDay: 0, capWt: 0.5, brkHigh: 15, brkLow: 7.5 }],
  ['SAFE_CAP5 G20',    { maxOpen: 10, pctEq: 0.10, slKey: 'o8g20', skipBr: 55, maxCapDay: 0, capWt: 0.5, brkHigh: 15, brkLow: 7.5 }],
  ['SAFE20S_C5 G0',    { maxOpen: 20, pctEq: 0.05, slKey: 'o8', skipBr: 55, maxCapDay: 0, capWt: 0.5, brkHigh: 15, brkLow: 7.5 }],
  ['SAFE20S_C5 G10',   { maxOpen: 20, pctEq: 0.05, slKey: 'o8g', skipBr: 55, maxCapDay: 0, capWt: 0.5, brkHigh: 15, brkLow: 7.5 }],
  ['SAFE20S_C5 G20',   { maxOpen: 20, pctEq: 0.05, slKey: 'o8g20', skipBr: 55, maxCapDay: 0, capWt: 0.5, brkHigh: 15, brkLow: 7.5 }]
];
for (const [nm, cfg] of CFGS) {
  let eq = 1000, pk = 1000, brk = false, open = [], act = new Set(), cd = new Map(), trs = [], capDay = new Map();
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; if (cfg.brkHigh > 0) { if (d >= cfg.brkHigh) brk = true; else if (d <= cfg.brkLow) brk = false; } cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1); } };
  for (const e of evs) {
    fl(e.ts);
    const isC = e.code === 'CAPITULATION_FLIP';
    if (isC && cfg.useCap === false) continue;
    if (isC && cfg.skipBr > 0 && e.breadth >= cfg.skipBr) continue;
    const dk = new Date(e.ts).toISOString().slice(0, 10);
    if (isC && cfg.maxCapDay > 0 && (capDay.get(dk) || 0) >= cfg.maxCapDay) continue;
    if (act.has(e.sym) || (cd.get(e.sym) || 0) > e.ts || open.length >= (cfg.maxOpen || 10)) continue;
    let mult = 1.0;
    if (cfg.phys) mult = isC ? (e.breadth < 30 ? 1.5 : (e.breadth >= 55 ? 0.5 : 1.0)) : (e.atrPct >= 3.5 ? 1.5 : (e.atrPct < 2.0 ? 0.5 : 1.0));
    else if (isC && cfg.capWt) mult = cfg.capWt;
    if (cfg.brkHigh > 0 && brk) mult *= 0.5;
    const u = open.reduce((s, o) => s + o.m, 0), rawM = eq * (cfg.pctEq || 0.10) * mult, av = Math.max(0, eq - u);
    const m = cfg.phys ? Math.min(av, rawM) : (av >= rawM ? rawM : 0);
    if (m < Math.max(10, rawM * 0.5)) continue;
    if (isC) capDay.set(dk, (capDay.get(dk) || 0) + 1);
    const o = e[cfg.slKey];
    const tr = { sym: e.sym, qtr: e.qtr, ts: e.ts, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)), path: o.path };
    act.add(e.sym); open.push(tr); trs.push(tr);
  }
  fl(1e15);
  const nB = Math.ceil((T1 - T0) / BAR_MS) + 2, rd = new Float64Array(nB + 2), mw = new Float64Array(nB), mc = new Float64Array(nB);
  for (const t of trs) { const s = Math.max(0, Math.floor((t.ts - T0) / BAR_MS)), en = Math.min(nB - 1, s + t.path.length - 1); for (let k = 0; k < t.path.length - 1; k++) { const b = s + k; if (b >= nB) break; mc[b] += Math.max(-t.m, t.m * (t.path[k].c / 100)); mw[b] += Math.max(-t.m, t.m * (t.path[k].w / 100)); } rd[Math.min(nB, en)] += t.pnl; }
  let rr = 1000, pkW = 1000, ddW = 0, pe = 1000, ld = -1; const dRet = new Array(N_DAYS).fill(0);
  for (let b = 0; b < nB; b++) { rr += rd[b]; const ew = rr + mw[b], ec = rr + mc[b]; if (ew > pkW) pkW = ew; ddW = Math.max(ddW, (pkW - ew) / pkW * 100); const di = Math.floor((b * BAR_MS) / DAY_MS); if (di >= 0 && di < N_DAYS && di !== ld && b % 96 === 95) { dRet[di] = pe > 0 ? (ec - pe) / pe : 0; pe = ec; ld = di; } }
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const q1 = trs.filter((t) => t.qtr === 'Q1_25').reduce((s, t) => s + t.pnl, 0);
  const q2 = trs.filter((t) => t.qtr === 'Q2_25').reduce((s, t) => s + t.pnl, 0);
  console.log(`  ${nm.padEnd(24)} | $${eq.toFixed(0).padStart(5)} | MTM-W ${ddW.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2).padStart(5)} | tr=${String(trs.length).padStart(3)} | Q1:$${q1.toFixed(0).padStart(4)} Q2:$${q2.toFixed(0).padStart(4)}`);
}
