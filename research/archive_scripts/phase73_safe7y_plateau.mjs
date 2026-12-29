/**
 * PHASE 73 — `SAFE_7Y` PLATEAU, `2021–2024` `FS` CLIFF, `PHYS_SAFE` & `50/50` FRONTIER
 *
 * Tests whether `SAFE_DAY3` (`SL8/50, skip CAP br>=55, max 3 CAP/day, DD-Brake 15/7.5->0.5x`)
 * is a WIDE MOUNTAIN or a knife-edge across:
 *   1. `BLIND 2021-2024` (`387` coins, `4` unseen years incl. `2022` Luna/FTX!)
 *   2. `UNSEEN 2025-2026 LISTINGS` (`223` brand-new coins, 0 overlap!)
 *   3. `18M 2025-2026` (`155` coins, exact `52k`-bar MTM + `GAP+10%` + `ex5C` + `SR` + `Cal`!)
 *
 * Also checks:
 *   - Does the `FS 0.0 bp` funding cliff hold in `2021-2024` AND `UNSEEN 223`?
 *   - Does `maxCapDay`, `skipBr`, `DD-Brake`, `SL`, `capWt` form a wide plateau?
 *   - Does `FS`-only (`0` CAP) beat `SAFE_DAY3` or does `CAP` add real diversification?
 *   - Exact year-by-year table (`2021 | 2022 | 2023 | 2024 | 2025 | 2026`) with FIXED `closed.push(...)`!
 *   - Exact `18M` `50/50 V5` blends & `Boot5k` for top plateau survivors!
 *   - Live mover-only breadth vs full-universe breadth parity on `skipBr >= 55%`!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, BAR_MS = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]; };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

async function load1hEvents(kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const gCnt = new Map(), tCnt = new Map(), loaded = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 150 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k++) { const ts = Number(kl[k][0]); tCnt.set(ts, (tCnt.get(ts) || 0) + 1); if (Number(kl[k][4]) > Number(kl[k - 24][4])) gCnt.set(ts, (gCnt.get(ts) || 0) + 1); }
      return { sym, kl, fl: fl.map((r) => ({ t: Number(r[0]), r: Number(r[1]) })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) loaded.push(c);
  }
  const btcMap = new Map((loaded.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [Number(r[0]), Number(r[4])]));
  const evs = [];
  const fsAll = [];
  for (const { sym, kl, fl } of loaded) {
    const qvPref = new Float64Array(kl.length + 1);
    for (let k = 0; k < kl.length; k++) qvPref[k + 1] = qvPref[k] + Number(kl[k][6] || Number(kl[k][5] || 0) * Number(kl[k][4] || 0));
    let fIdx = 0;
    for (let k = 48; k < kl.length - 50; k++) {
      const r = kl[k], ts = Number(r[0]), cl = Number(r[4]), r24 = Number(kl[k - 24][4]);
      if (!(cl > 0 && r24 > 0)) continue;
      const chg24h = ((cl - r24) / r24) * 100, qv24 = qvPref[k + 1] - qvPref[k + 1 - 24];
      if (Math.abs(chg24h) < 8 || qv24 < 5_000_000) continue;
      while (fIdx + 1 < fl.length && fl[fIdx + 1].t <= ts) fIdx++;
      const fundRate = fl.length && fl[fIdx].t <= ts ? fl[fIdx].r : 0;
      const slice = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slice.push({ time: Number(b[0]), open: Number(b[1]), high: Number(b[2]), low: Number(b[3]), close: Number(b[4]), volume: Number(b[5] || 0) }); }
      const cvd = computeCandleCVDProxy(slice, 10).normalizedSlope;
      const btcNow = btcMap.get(ts) || 0, btc24 = btcMap.get(ts - DAY_MS) || 0;
      const rv = slice.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slice.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const l3 = Math.max(...slice.slice(-3).map((c) => c.high)), p3 = Math.max(...slice.slice(-6, -3).map((c) => c.high));
      const res = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg24h, quoteVolume24h: qv24, candles: slice, fundingRate: fundRate, oiChangePct: 0, oiDivergenceBearish: l3 > p3 && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg24h <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg24h - (btcNow > 0 && btc24 > 0 ? ((btcNow - btc24) / btc24) * 100 : 0), pumpAgeLegs: chg24h > 55 ? 3 : chg24h > 25 ? 2 : 1 });
      const code = res.state?.code;
      if (code !== 'FLIP_SHORT' && code !== 'CAPITULATION_FLIP') continue;
      const ePx = Number(kl[k + 1][1]); if (!(ePx > 0)) continue;
      const atr1h = calcAtr(slice, 14) || ePx * 0.03;
      const tot = tCnt.get(ts) || 0, breadth = tot ? ((gCnt.get(ts) || 0) / tot) * 100 : 50;
      const isShort = code === 'FLIP_SHORT';
      const eval48 = (slA, slC, gap = 0) => {
        const d = Math.min(ePx * slC, Math.max(ePx * 0.02, atr1h * (slA / 2)));
        const sl = isShort ? ePx + d : ePx - d, tp = !isShort ? ePx * 2.0 : 0;
        let xp = ePx, cf = 0, ei = 47, isTp = false;
        for (let f = 1; f <= 48 && k + f < kl.length; f++) {
          const br = kl[k + f], o = Number(br[1]), h = Number(br[2]), l = Number(br[3]), c = Number(br[4]);
          if (isShort ? h >= sl : l <= sl) { xp = (isShort ? Math.max(sl, o) * (1 + (0.20 + gap) / 100) : Math.min(sl, o) * (1 - (0.20 + gap) / 100)); ei = f; break; }
          if (tp > 0 && h >= tp) { xp = tp; isTp = true; ei = f; break; }
          if (f === 48) { xp = c; ei = f; }
        }
        const exTs = Number(kl[Math.min(kl.length - 1, k + ei)][0]);
        for (let q = fIdx + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
        const g = (isShort ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100;
        return { r: g + (isShort ? cf * 100 : -cf * 100) - (isTp ? 0.09 : 0.12), exitTs: exTs };
      };
      const o8 = eval48(8, 0.50);
      if (code === 'FLIP_SHORT') fsAll.push({ fundBps: fundRate * 1e4, r: o8.r, yr: new Date(ts).getUTCFullYear() });
      if (code === 'FLIP_SHORT' && !(fundRate < 0)) continue;
      evs.push({ sym, ts, yr: new Date(ts).getUTCFullYear(), code, atrPct: (atr1h / ePx) * 50, breadth, o6: eval48(6, 0.35), o8, o8g: eval48(8, 0.50, 10) });
    }
  }
  evs.sort((a, b) => a.ts - b.ts);
  return { evs, fsAll };
}

function sim18(ev, slAtr, slCap, gap = 0, fee = 0.12, slip = 0.20) {
  const e = ev.nextOpen, isS = ev.dir === 'SHORT', d = Math.min(e * slCap, Math.max(e * 0.02, (ev.atr || e * 0.015) * slAtr));
  const sl = isS ? e + d : e - d, tp = !isS ? e * 2.0 : 0;
  let xp = e, cf = 0, ei = 0; const lim = Math.min(192, ev.fwd.length); const path = [];
  for (let f = 0; f < lim; f++) {
    const [o, h, l, c, bf] = ev.fwd[f]; cf += bf;
    if (isS ? h >= sl : l <= sl) {
      xp = isS ? Math.max(sl, o) * (1 + (slip + gap) / 100) : Math.min(sl, o) * (1 - (slip + gap) / 100);
      ei = f; const rn = (isS ? (e - xp) / e : (xp - e) / e) * 100 + (isS ? cf * 100 : -cf * 100) - fee; path.push({ c: rn, w: rn }); return { r: rn, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
    }
    if (tp > 0 && h >= tp) { ei = f; const rn = 100 - cf * 100 - Math.max(0.04, fee - 0.03); path.push({ c: rn, w: rn }); return { r: rn, exitTs: ev.ts + (ei + 1) * BAR_MS, path }; }
    const gC = (isS ? (e - c) / e : (c - e) / e) * 100, gW = (isS ? (e - h) / e : (l - e) / e) * 100, fA = isS ? cf * 100 : -cf * 100;
    path.push({ c: gC + fA - fee * 0.5, w: gW + fA - fee * 0.5 });
    if (f === lim - 1) { xp = c; ei = f; }
  }
  return { r: (isS ? (e - xp) / e : (xp - e) / e) * 100 + (isS ? cf * 100 : -cf * 100) - fee, exitTs: ev.ts + (ei + 1) * BAR_MS, path };
}

function runSim(evs, { slKey = 'o8', skipBr = 55, maxCapDay = 3, capWt = 1.0, fsWt = 1.0, brkHigh = 15, brkLow = 7.5, brkMult = 0.5, useCap = true, maxOpen = 10, pctEq = 0.10 } = {}) {
  let eq = 1000, pk = 1000, dd = 0, braking = false, open = [], act = new Set(), cd = new Map(), closed = [];
  const capDayCnt = new Map();
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) {
      const t = open[i];
      eq += t.pnl; if (eq > pk) pk = eq;
      const cdDd = pk > 0 ? (pk - eq) / pk * 100 : 0;
      dd = Math.max(dd, cdDd);
      if (brkHigh > 0) { if (cdDd >= brkHigh) braking = true; else if (cdDd <= brkLow) braking = false; }
      cd.set(t.sym, t.exitTs + 24 * HOUR_MS);
      act.delete(t.sym);
      closed.push(t);
      open.splice(i, 1);
    }
  };
  for (const e of evs) {
    fl(e.ts);
    const isCap = e.code === 'CAPITULATION_FLIP';
    if (isCap && !useCap) continue;
    if (isCap && skipBr > 0 && e.breadth >= skipBr) continue;
    const dk = new Date(e.ts).toISOString().slice(0, 10);
    if (isCap && maxCapDay > 0 && (capDayCnt.get(dk) || 0) >= maxCapDay) continue;
    if (act.has(e.sym) || (cd.get(e.sym) || 0) > e.ts || open.length >= maxOpen) continue;
    let mult = isCap ? capWt : fsWt;
    if (brkHigh > 0 && braking) mult *= brkMult;
    const used = open.reduce((s, o) => s + o.m, 0), m = Math.min(eq - used, eq * pctEq * mult);
    if (m < 10) continue;
    if (isCap) capDayCnt.set(dk, (capDayCnt.get(dk) || 0) + 1);
    act.add(e.sym);
    open.push({ sym: e.sym, yr: e.yr, code: e.code, exitTs: e[slKey].exitTs, m, pnl: Math.max(-m, m * (e[slKey].r / 100)) });
  }
  fl(1e15);
  const yrs = [...new Set(closed.map((t) => t.yr))].sort();
  const byY = yrs.map((y) => `${y}:${closed.filter(t=>t.yr===y).reduce((s,t)=>s+t.pnl,0).toFixed(0)}`).join('|');
  const posY = yrs.filter((y) => closed.filter(t=>t.yr===y).reduce((s,t)=>s+t.pnl,0) > 0).length;
  return { eq, dd, n: closed.length, byY, posY, nY: yrs.length };
}

function run18Mtm(evs18, allDays, v5Ret, rawCfg) {
  const cfg = { slKey: 'o8', skipBr: 55, maxCapDay: 3, capWt: 1.0, fsWt: 1.0, brkHigh: 15, brkLow: 7.5, brkMult: 0.5, useCap: true, maxOpen: 10, pctEq: 0.10, gap: 0, ...rawCfg };
  const T0 = Date.parse(allDays[0] + 'T00:00:00Z'), T1 = Date.parse(allDays.at(-1) + 'T23:45:00Z'), N_DAYS = allDays.length;
  const slA = cfg.slKey === 'o6' ? 6 : 8, slC = cfg.slKey === 'o6' ? 0.35 : 0.50;
  let eq = 1000, pk = 1000, brk = false, open = [], act = new Set(), cd = new Map(), trs = [], capDay = new Map();
  const fl = (ts) => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) {
      const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq;
      const d = (pk - eq) / pk * 100;
      if (cfg.brkHigh > 0) { if (d >= cfg.brkHigh) brk = true; else if (d <= cfg.brkLow) brk = false; }
      cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1);
    }
  };
  for (const ev of evs18) {
    fl(ev.ts);
    const isCap = ev.code === 'CAPITULATION_FLIP';
    if (isCap && cfg.useCap === false) continue;
    if (isCap && cfg.skipBr > 0 && ev.breadth >= cfg.skipBr) continue;
    const dk = new Date(ev.ts).toISOString().slice(0, 10);
    if (isCap && cfg.maxCapDay > 0 && (capDay.get(dk) || 0) >= cfg.maxCapDay) continue;
    if (act.has(ev.sym) || (cd.get(ev.sym) || 0) > ev.ts || open.length >= (cfg.maxOpen || 10)) continue;
    const used = open.reduce((s, o) => s + o.m, 0);
    const mult = (isCap ? (cfg.capWt ?? 1.0) : (cfg.fsWt ?? 1.0)) * (cfg.brkHigh > 0 && brk ? (cfg.brkMult ?? 0.5) : 1.0);
    const m = Math.min(eq - used, eq * (cfg.pctEq || 0.10) * mult);
    if (m < 10) continue;
    const o = sim18(ev, slA, slC, cfg.gap || 0, cfg.gap ? 0.5 : 0.12, cfg.gap ? 0.5 : 0.20);
    if (isCap) capDay.set(dk, (capDay.get(dk) || 0) + 1);
    const tr = { sym: ev.sym, ts: ev.ts, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)), path: o.path };
    act.add(ev.sym); open.push(tr); trs.push(tr);
  }
  fl(1e15);
  const nB = Math.ceil((T1 - T0) / BAR_MS) + 2, rd = new Float64Array(nB + 2), mw = new Float64Array(nB), mc = new Float64Array(nB);
  for (const t of trs) { const s = Math.max(0, Math.floor((t.ts - T0) / BAR_MS)), e = Math.min(nB - 1, s + t.path.length - 1); for (let k = 0; k < t.path.length - 1; k++) { const b = s + k; if (b >= nB) break; mc[b] += Math.max(-t.m, t.m * (t.path[k].c / 100)); mw[b] += Math.max(-t.m, t.m * (t.path[k].w / 100)); } rd[Math.min(nB, e)] += t.pnl; }
  let rr = 1000, pkW = 1000, ddW = 0, pe = 1000, ld = -1; const dRet = new Array(N_DAYS).fill(0);
  for (let b = 0; b < nB; b++) { rr += rd[b]; const ew = rr + mw[b], ec = rr + mc[b]; if (ew > pkW) pkW = ew; ddW = Math.max(ddW, (pkW - ew) / pkW * 100); const di = Math.floor((b * BAR_MS) / DAY_MS); if (di >= 0 && di < N_DAYS && di !== ld && b % 96 === 95) { dRet[di] = pe > 0 ? (ec - pe) / pe : 0; pe = ec; ld = di; } }
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const cal = ddW > 0 ? (((eq / 1000) ** (365 / N_DAYS) - 1) * 100) / ddW : 0;
  const byC = new Map(); for (const t of trs) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex5 = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  let eB = 10000, pkB = 10000, ddB = 0; const rB = allDays.map((_, i) => { const r = 0.5 * v5Ret[i] + 0.5 * dRet[i]; eB *= (1 + r); pkB = Math.max(pkB, eB); ddB = Math.max(ddB, (pkB - eB) / pkB * 100); return r; });
  return { eq, ddW, sr, cal, ex5, n: trs.length, bEq: eB, bDd: ddB, bSr: (mean(rB) / std(rB)) * Math.sqrt(365) };
}

const [{ evs: ev21, fsAll: fs21 }, { evs: evNew, fsAll: fsNew }] = await Promise.all([
  load1hEvents(path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  load1hEvents(path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'))
]);
const ev18raw = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_events_18m.json'), 'utf8')).events;
const ev18 = ev18raw.filter((e) => (e.code === 'FLIP_SHORT' && e.fundRate < 0) || (e.code === 'CAPITULATION_FLIP' && e.oiChg4h < 0));
const v5Raw = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase54_v5_18m_daily.json'), 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const allDays = [...v5ByDay.keys()].sort();
const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);

console.log('=== 1. `FS` 0.0 BP FUNDING CLIFF CHECK (BLIND `2021-2024` & `UNSEEN 223`) ===');
const BINS = [[-999, -5], [-5, -2], [-2, 0], [0, 1], [1, 3], [3, 999]];
for (const [nm, arr] of [['2021-2024 (387 coins)', fs21], ['UNSEEN 223 (2025-26)', fsNew]]) {
  console.log(`  [${nm}]`);
  for (const [lo, hi] of BINS) {
    const sub = arr.filter((x) => x.fundBps >= lo && x.fundBps < hi);
    if (!sub.length) continue;
    const m = mean(sub.map((x) => x.r)), wr = (sub.filter((x) => x.r > 0).length / sub.length) * 100;
    console.log(`    [${lo === -999 ? '-inf' : lo}, ${hi === 999 ? '+inf' : hi}) bp : n=${String(sub.length).padStart(3)} | avg ${m >= 0 ? '+' : ''}${m.toFixed(2)}% | WR ${wr.toFixed(0)}%`);
  }
}

console.log('\n=== 2. `SAFE_7Y` PARAMETER PLATEAU (ALL 3 MULTI-YEAR DATASETS, `<=1.0x`) ===');
const GRID = [
  ['BASE SL8 (no br, no day, no brk)', { slKey: 'o8', skipBr: 0, maxCapDay: 0, brkHigh: 0 }],
  ['BASE SL6 (no br, no day, no brk)', { slKey: 'o6', skipBr: 0, maxCapDay: 0, brkHigh: 0 }],
  ['FS_ONLY  (SL8, 0 CAP, brk 15/7.5)', { slKey: 'o8', useCap: false, brkHigh: 15, brkLow: 7.5 }],
  ['skipBr=45, max3C, brk15',          { slKey: 'o8', skipBr: 45, maxCapDay: 3 }],
  ['skipBr=50, max3C, brk15',          { slKey: 'o8', skipBr: 50, maxCapDay: 3 }],
  ['skipBr=55, max3C, brk15 (SAFE7Y)', { slKey: 'o8', skipBr: 55, maxCapDay: 3 }],
  ['skipBr=60, max3C, brk15',          { slKey: 'o8', skipBr: 60, maxCapDay: 3 }],
  ['skipBr=65, max3C, brk15',          { slKey: 'o8', skipBr: 65, maxCapDay: 3 }],
  ['skipBr=55, max1C, brk15',          { slKey: 'o8', skipBr: 55, maxCapDay: 1 }],
  ['skipBr=55, max2C, brk15',          { slKey: 'o8', skipBr: 55, maxCapDay: 2 }],
  ['skipBr=55, max4C, brk15',          { slKey: 'o8', skipBr: 55, maxCapDay: 4 }],
  ['skipBr=55, max5C, brk15',          { slKey: 'o8', skipBr: 55, maxCapDay: 5 }],
  ['skipBr=55, maxInfC, brk15',        { slKey: 'o8', skipBr: 55, maxCapDay: 0 }],
  ['skipBr=55, max3C, no brk',         { slKey: 'o8', skipBr: 55, maxCapDay: 3, brkHigh: 0 }],
  ['skipBr=55, max3C, brk12/6',        { slKey: 'o8', skipBr: 55, maxCapDay: 3, brkHigh: 12, brkLow: 6 }],
  ['skipBr=55, max3C, brk20/10',       { slKey: 'o8', skipBr: 55, maxCapDay: 3, brkHigh: 20, brkLow: 10 }],
  ['skipBr=55, max3C, SL6/35, brk15',  { slKey: 'o6', skipBr: 55, maxCapDay: 3 }],
  ['skipBr=55, CAP.5, brk15 (CAP5)',   { slKey: 'o8', skipBr: 55, maxCapDay: 0, capWt: 0.5 }],
  ['skipBr=55, CAP.75, brk15',         { slKey: 'o8', skipBr: 55, maxCapDay: 0, capWt: 0.75 }],
  ['skipBr=55, CAP.5, max3C, brk15',   { slKey: 'o8', skipBr: 55, maxCapDay: 3, capWt: 0.5 }]
];

console.log(`${'Config'.padEnd(34)} | ${'21-24 eq(rDD)'.padEnd(15)} | ${'New223 eq(rDD)'.padEnd(15)} | ${'18M eq/DD/SR'.padEnd(18)} | ${'GAP+10%'.padEnd(11)} | 50/50 V5`);
for (const [nm, cfg] of GRID) {
  const r21 = runSim(ev21, cfg);
  const rN = runSim(evNew, cfg);
  const m18 = run18Mtm(ev18, allDays, v5Ret, cfg);
  const g18 = run18Mtm(ev18, allDays, v5Ret, { ...cfg, gap: 10 });
  console.log(`${nm.padEnd(34)} | $${r21.eq.toFixed(0).padStart(4)}(${r21.dd.toFixed(1).padStart(4)}%) ${r21.posY}/${r21.nY} | $${rN.eq.toFixed(0).padStart(4)}(${rN.dd.toFixed(1).padStart(4)}%) ${rN.posY}/${rN.nY} | $${m18.eq.toFixed(0).padStart(4)}/${m18.ddW.toFixed(1).padStart(4)}%/S${m18.sr.toFixed(2)} | $${g18.eq.toFixed(0).padStart(4)}/ex${g18.ex5.toFixed(0).padStart(4)} | $${m18.bEq.toFixed(0)}/${m18.bDd.toFixed(1)}%/S${m18.bSr.toFixed(2)}`);
}

console.log('\n=== 3. YEAR-BY-YEAR BREAKDOWN (FIXED `closed.push`) ===');
for (const [nm, cfg] of [
  ['SAFE_DAY3 (SL8,br55,m3C,b15)', { slKey: 'o8', skipBr: 55, maxCapDay: 3 }],
  ['SAFE_CAP5 (SL8,br55,CAP.5,b15)', { slKey: 'o8', skipBr: 55, maxCapDay: 0, capWt: 0.5 }],
  ['FS_ONLY   (SL8,0 CAP,b15)', { slKey: 'o8', useCap: false }],
  ['SL8_BASE  (no guards)', { slKey: 'o8', skipBr: 0, maxCapDay: 0, brkHigh: 0 }]
]) {
  const r21 = runSim(ev21, cfg), rN = runSim(evNew, cfg);
  console.log(`  ${nm.padEnd(30)} | 21-24 [n=${r21.n}] ${r21.byY} | New223 [n=${rN.n}] ${rN.byY}`);
}
