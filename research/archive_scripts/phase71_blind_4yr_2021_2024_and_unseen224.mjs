/**
 * PHASE 71 (P13) — ULTIMATE BLIND MULTI-CYCLE PROOF (NEVER TOUCHED BY `WALLET A`!):
 *   1. `archive_2021_2024_1h` + `archive_2021_2025h1_funding` (`397` coins, `4` FULL UNSEEN YEARS:
 *      `2021` Bull, `2022` Luna/FTX Nuclear Bear, `2023` Chop, `2024` ETF Bull!)
 *   2. `unseen_2025_2026_listings` (`224` brand-new coins, ZERO overlap w/ `155`-coin research set!)
 *   3. `mega_7y/1d` + `funding` (`761` coins, `2020–2026`, **INCLUDING DELISTED COINS** — ZERO SURVIVORSHIP!)
 *
 * Tests EVERY SINGLE pillar of `A_REBORN_PHYS_10S` blindly:
 *   - `FS (fund < 0)` vs `FS (fund >= 0)` (does the `0.0 bp` cliff hold in 2021-2024 & 224 unseen?)
 *   - `FS atrPct` (`< 2%` vs `>= 2%` vs `>= 3.5%` — scaled to `1h` bars accurately!)
 *   - `CAP` (`liqFlush` + `breadth < 30%` vs `>= 55%`!)
 *   - `SL6/35` vs `SL8/50` + `TP+100%` + `48h` hold!
 *   - Year-by-year table (`2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026`)!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

async function run1hArchive(name, kDir, fDir, maxCoins = 400) {
  const t0 = Date.now();
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).slice(0, maxCoins);

  // Pass 1: BTC close + breadth map (hourly)
  const gCnt = new Map(), tCnt = new Map();
  const loaded = [];
  for (let i = 0; i < syms.length; i += 25) {
    const chunk = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 150 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k++) {
        const ts = Number(kl[k][0]);
        tCnt.set(ts, (tCnt.get(ts) || 0) + 1);
        if (Number(kl[k][4]) > Number(kl[k - 24][4])) gCnt.set(ts, (gCnt.get(ts) || 0) + 1);
      }
      return { sym, kl, fl: fl.map((r) => ({ t: Number(r[0]), r: Number(r[1]) })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of chunk) if (c) loaded.push(c);
  }
  const btc = loaded.find((x) => x.sym === 'BTCUSDT');
  const btcMap = new Map((btc?.kl || []).map((r) => [Number(r[0]), Number(r[4])]));

  const evs = [];
  for (const { sym, kl, fl } of loaded) {
    const qvPref = new Float64Array(kl.length + 1);
    for (let k = 0; k < kl.length; k++) qvPref[k + 1] = qvPref[k] + Number(kl[k][6] || Number(kl[k][5] || 0) * Number(kl[k][4] || 0));
    let fIdx = 0;
    for (let k = 48; k < kl.length - 50; k++) {
      const r = kl[k], ts = Number(r[0]), cl = Number(r[4]), r24 = Number(kl[k - 24][4]);
      if (!(cl > 0 && r24 > 0)) continue;
      const chg24h = ((cl - r24) / r24) * 100;
      const qv24 = qvPref[k + 1] - qvPref[k + 1 - 24];
      if (Math.abs(chg24h) < 8 || qv24 < 5_000_000) continue;
      while (fIdx + 1 < fl.length && fl[fIdx + 1].t <= ts) fIdx++;
      const fundRate = fl.length && fl[fIdx].t <= ts ? fl[fIdx].r : 0;
      const slice = [];
      for (let j = k - 48; j <= k; j++) {
        const b = kl[j];
        slice.push({ time: Number(b[0]), open: Number(b[1]), high: Number(b[2]), low: Number(b[3]), close: Number(b[4]), volume: Number(b[5] || 0) });
      }
      const cvd = computeCandleCVDProxy(slice, 10).normalizedSlope;
      const btcNow = btcMap.get(ts) || 0, btc24 = btcMap.get(ts - DAY_MS) || 0;
      const btcChg24 = btcNow > 0 && btc24 > 0 ? ((btcNow - btc24) / btc24) * 100 : 0;
      const rv = slice.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slice.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const l3 = Math.max(...slice.slice(-3).map((c) => c.high)), p3 = Math.max(...slice.slice(-6, -3).map((c) => c.high));
      const res = evaluateToken({
        symbol: sym, exchange: 'BACKTEST', price: cl, change24hPct: chg24h, quoteVolume24h: qv24,
        candles: slice, fundingRate: fundRate, oiChangePct: 0,
        oiDivergenceBearish: l3 > p3 && vr < -0.15,
        spotCvdSlope: cvd, perpCvdSlope: cvd,
        liqFlushDetected: chg24h <= -14 && vr > 0.8,
        hasOnChainData: false, btcRelativeStrengthPct: chg24h - btcChg24,
        pumpAgeLegs: chg24h > 55 ? 3 : chg24h > 25 ? 2 : 1
      });
      const code = res.state?.code;
      if (code !== 'FLIP_SHORT' && code !== 'CAPITULATION_FLIP') continue;
      const ePx = Number(kl[k + 1][1]); if (!(ePx > 0)) continue;
      const atr1h = calcAtr(slice, 14) || ePx * 0.03;
      const atrPct1h = (atr1h / ePx) * 100;
      const tot = tCnt.get(ts) || 0, breadth = tot ? ((gCnt.get(ts) || 0) / tot) * 100 : 50;
      const isShort = code === 'FLIP_SHORT';
      const eval48 = (slA, slC, tpL, gap = 0) => {
        // 1h ATR is ~2x 15m ATR -> scale 6x15m -> 3x1h (8x15m -> 4x1h)!
        const d = Math.min(ePx * slC, Math.max(ePx * 0.02, atr1h * (slA / 2)));
        const sl = isShort ? ePx + d : ePx - d;
        const tp = (!isShort && tpL > 0) ? ePx * (1 + tpL) : 0;
        let xp = ePx, cf = 0, ei = 47, isTp = false, isSl = false;
        for (let f = 1; f <= 48 && k + f < kl.length; f++) {
          const br = kl[k + f], bts = Number(br[0]);
          let ff = fIdx;
          // accumulate funding strictly inside this hour
          if (f === 1) { while (ff + 1 < fl.length && fl[ff + 1].t <= ts) ff++; }
          const o = Number(br[1]), h = Number(br[2]), l = Number(br[3]), c = Number(br[4]);
          if (isShort ? h >= sl : l <= sl) {
            const base = isShort ? Math.max(sl, o) : Math.min(sl, o);
            xp = isShort ? base * (1 + (0.20 + gap) / 100) : base * (1 - (0.20 + gap) / 100);
            ei = f; isSl = true; break;
          }
          if (tp > 0 && h >= tp) { xp = tp; isTp = true; ei = f; break; }
          if (f === 48) { xp = c; ei = f; }
        }
        // exact funding sum (ts, exitTs]
        const exTs = Number(kl[Math.min(kl.length - 1, k + ei)][0]);
        for (let q = fIdx + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
        const g = (isShort ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100;
        return { r: g + (isShort ? cf * 100 : -cf * 100) - (isTp ? 0.09 : 0.12), exitTs: exTs, isSl, isTp };
      };
      evs.push({ sym, ts, yr: new Date(ts).getUTCFullYear(), code, fundBps: fundRate * 1e4, atrPct1h, breadth, o6: eval48(6, 0.35, 1.0), o8: eval48(8, 0.50, 1.0), o6NoTp: eval48(6, 0.35, 0) });
    }
  }
  evs.sort((a, b) => a.ts - b.ts);
  console.log(`\n================ ${name} (${loaded.length} coins, ${evs.length} FS/CAP events, ${((Date.now()-t0)/1000).toFixed(1)}s) ================`);
  const show = (lbl, arr, key = 'o6') => {
    if (!arr.length) return console.log(`  ${lbl.padEnd(32)} | n=   0`);
    const rs = arr.map((x) => x[key].r);
    const gP = rs.filter((x) => x > 0).reduce((s, x) => s + x, 0), gN = Math.abs(rs.filter((x) => x < 0).reduce((s, x) => s + x, 0));
    const yrs = [...new Set(arr.map((x) => x.yr))].sort().map((y) => `${y}:${mean(arr.filter(x=>x.yr===y).map(x=>x[key].r)).toFixed(1)}%`).join(' | ');
    console.log(`  ${lbl.padEnd(32)} | n=${String(arr.length).padStart(4)} | avg ${mean(rs).toFixed(2).padStart(6)}% WR ${(rs.filter(x=>x>0).length/rs.length*100).toFixed(0).padStart(2)}% PF ${(gN>0?gP/gN:99).toFixed(2)} | ${yrs}`);
  };
  const fsAll = evs.filter((e) => e.code === 'FLIP_SHORT');
  const capAll = evs.filter((e) => e.code === 'CAPITULATION_FLIP');
  show('FS  (fund <  0bp, SL6/35)', fsAll.filter((e) => e.fundBps < 0));
  show('FS  (fund >= 0bp, SL6/35)', fsAll.filter((e) => e.fundBps >= 0));
  show('FS  (f<0 & atr1h >= 4.0% [~2%])', fsAll.filter((e) => e.fundBps < 0 && e.atrPct1h >= 4.0));
  show('FS  (f<0 & atr1h <  4.0%)', fsAll.filter((e) => e.fundBps < 0 && e.atrPct1h < 4.0));
  show('CAP (ALL, SL6/35 + TP100)', capAll, 'o6');
  show('CAP (ALL, SL6/35 NO-TP)', capAll, 'o6NoTp');
  show('CAP (ALL, SL8/50 + TP100)', capAll, 'o8');
  show('CAP (breadth < 30%)', capAll.filter((e) => e.breadth < 30));
  show('CAP (breadth 30-55%)', capAll.filter((e) => e.breadth >= 30 && e.breadth < 55));
  show('CAP (breadth >= 55%)', capAll.filter((e) => e.breadth >= 55));

  const runPort = (lbl, key, phys = false) => {
    let eq = 1000, pk = 1000, dd = 0, open = [], act = new Set(), cd = new Map(), closed = [];
    const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { eq += open[i].pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); cd.set(open[i].sym, open[i].exitTs + 24 * HOUR_MS); act.delete(open[i].sym); closed.push(open[i]); open.splice(i, 1); } };
    for (const e of evs) {
      fl(e.ts);
      if (e.code === 'FLIP_SHORT' && !(e.fundBps < 0)) continue;
      if (act.has(e.sym) || (cd.get(e.sym) || 0) > e.ts || open.length >= 10) continue;
      const mult = !phys ? 1.0 : (e.code === 'FLIP_SHORT' ? (e.atrPct1h >= 7.0 ? 1.5 : (e.atrPct1h < 4.0 ? 0.5 : 1.0)) : (e.breadth < 30 ? 1.5 : (e.breadth >= 55 ? 0.5 : 1.0)));
      const used = open.reduce((s, o) => s + o.m, 0), m = Math.min(eq - used, eq * 0.10 * mult);
      if (m < 10) continue;
      act.add(e.sym); open.push({ sym: e.sym, yr: e.yr, exitTs: e[key].exitTs, m, pnl: Math.max(-m, m * (e[key].r / 100)) });
    }
    fl(1e15);
    const byY = [...new Set(closed.map((t) => t.yr))].sort().map((y) => `${y}:$${closed.filter(t=>t.yr===y).reduce((s,t)=>s+t.pnl,0).toFixed(0)}`).join(' | ');
    console.log(`  PORT ${lbl.padEnd(28)} | $${eq.toFixed(0).padStart(7)} | rDD ${dd.toFixed(1).padStart(4)}% | tr=${String(closed.length).padStart(4)} | ${byY}`);
  };
  runPort('PRO_10S  (SL6/35, uni)', 'o6', false);
  runPort('PHYS_10S (SL6/35, phys)', 'o6', true);
  runPort('PRO_10S  (SL8/50, uni)', 'o8', false);
  runPort('PHYS_10S (SL8/50, phys)', 'o8', true);
}

await run1hArchive('BLIND 2021-2024 (4 UNSEEN YEARS!)', path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding'));
await run1hArchive('UNSEEN 2025-2026 LISTINGS (224 NEW COINS!)', path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'));

// Also quick 7Y (2020-2026, 761 coins incl. delisted!) daily capitulation + negative-funding crash test!
const dDir = path.join(CACHE, 'mega_7y', '1d'), dfDir = path.join(CACHE, 'mega_7y', 'funding');
const dFiles = (await fs.readdir(dDir)).filter((f) => f.endsWith('.json') && !isExcludedResMomSymbol(f.replace('.json', ''))).sort();
const dG = new Map(), dT = new Map(), dLoaded = [];
for (let i = 0; i < dFiles.length; i += 40) {
  const ch = await Promise.all(dFiles.slice(i, i + 40).map(async (f) => {
    const sym = f.replace('.json', '');
    const kl = await readJson(path.join(dDir, f));
    if (!Array.isArray(kl) || kl.length < 25) return null;
    const fl = await readJson(path.join(dfDir, f));
    for (let k = 1; k < kl.length; k++) { const ts = Number(kl[k][0]); dT.set(ts, (dT.get(ts) || 0) + 1); if (Number(kl[k][4]) > Number(kl[k - 1][4])) dG.set(ts, (dG.get(ts) || 0) + 1); }
    return { sym, kl, fl: Array.isArray(fl) ? fl.map((r) => ({ t: Number(r[0]), r: Number(r[1]) })).filter((x) => x.t > 0 && Number.isFinite(x.r)) : [] };
  }));
  for (const x of ch) if (x) dLoaded.push(x);
}
const caps7y = [], negShort7y = [], posShort7y = [];
for (const { sym, kl, fl } of dLoaded) {
  let fi = 0;
  for (let k = 14; k < kl.length - 3; k++) {
    const r = kl[k], ts = Number(r[0]), cl = Number(r[4]), pCl = Number(kl[k - 1][4]), qv = Number(r[5] || 0);
    if (!(cl > 0 && pCl > 0 && qv >= 10_000_000)) continue;
    const ret1d = ((cl - pCl) / pCl) * 100;
    const br = (dT.get(ts) || 0) ? ((dG.get(ts) || 0) / dT.get(ts)) * 100 : 50;
    while (fi + 1 < fl.length && fl[fi + 1].t <= ts + DAY_MS) fi++;
    const fr = fl.length && fl[fi].t <= ts + DAY_MS ? fl[fi].r * 1e4 : NaN;
    const entry = Number(kl[k + 1][1]); if (!(entry > 0)) continue;
    const exit2d = Number(kl[k + 2][4]); if (!(exit2d > 0)) continue;
    const yr = new Date(ts).getUTCFullYear();
    if (ret1d <= -18) caps7y.push({ sym, yr, br, r: Math.max(-50, Math.min(100, ((exit2d - entry) / entry) * 100 - 0.12)) });
    if (ret1d >= 20 && Number.isFinite(fr)) {
      const shR = Math.max(-50, ((entry - exit2d) / entry) * 100 - 0.12);
      if (fr < 0) negShort7y.push({ sym, yr, fr, r: shR });
      else posShort7y.push({ sym, yr, fr, r: shR });
    }
  }
}
console.log(`\n================ 7Y ZERO-SURVIVORSHIP DAILY CHECK (${dLoaded.length} coins, 2020-2026) ================`);
const s7 = (l, a) => console.log(`  ${l.padEnd(32)} | n=${String(a.length).padStart(5)} | avg ${mean(a.map(x=>x.r)).toFixed(2).padStart(6)}% WR ${(a.filter(x=>x.r>0).length/Math.max(1,a.length)*100).toFixed(0)}% | ` + [2020,2021,2022,2023,2024,2025,2026].map((y)=>{const z=a.filter(x=>x.yr===y); return z.length?`${String(y).slice(2)}:${mean(z.map(x=>x.r)).toFixed(1)}%`:"";}).filter(Boolean).join(' '));
s7('1d Flush <= -18% (ALL)', caps7y);
s7('1d Flush <= -18% (br < 30%)', caps7y.filter((x) => x.br < 30));
s7('1d Flush <= -18% (br >= 55%)', caps7y.filter((x) => x.br >= 55));
s7('1d Pump  >= +20% SHORT (f < 0)', negShort7y);
s7('1d Pump  >= +20% SHORT (f >= 0)', posShort7y);
