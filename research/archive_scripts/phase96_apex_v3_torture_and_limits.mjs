/**
 * PHASE 96 — PUSH `A_REBORN_APEX_V3` (`PROXY` + `skipFS fl≥50%` + `SS_INV 48h` + `PASS25`) TO ITS LIMITS!
 *
 * Tests strictly causally across:
 *   1. `18M` **`113.94M` REAL `1m` bars** (`phase93b_18m_1m_cvd_modes.json`, `PROXY`!)
 *   2. `2021–2024` (`387c`, incl. `2022` Luna/FTX crash!)
 *   3. `H1 2025` (`155c`, blind `15m`, `Q1/Q2` tariff shock!)
 *   4. `UNSEEN 223` (`223c`, new listings!)
 * ALL evaluated under BOTH `G0` AND `G20` (`GAP+20%`!), `DD`, `SR`, `ex5C`, year-by-year!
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
const P93B = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase93b_18m_1m_cvd_modes.json';
const V5_PATH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json';
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

const { events: e18all } = JSON.parse(await fs.readFile(P93B, 'utf8'));
const e18 = e18all.filter((e) => e.m.includes('P')); // PROXY 100%!
const v5Raw = JSON.parse(await fs.readFile(V5_PATH, 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const days18 = [...v5ByDay.keys()].sort();
const v5Ret18 = days18.map((d) => v5ByDay.get(d) || 0);

// 1. Dissect `SS_INV_48H` on `113.94M` real `1m` (`PROXY`) — what separates winners vs `H2_25` losers?
function dedup(evs, code) { const last = new Map(), o = []; for (const e of evs) { if (e.code !== code) continue; if (e.ts - (last.get(e.sym) || 0) < 12 * HOUR_MS) continue; last.set(e.sym, e.ts); o.push(e); } return o; }
const ss18 = dedup(e18, 'STRONG_SHORT');
console.log('=== 1. `SS_INV_48H` ANATOMY ON `113.94M` REAL `1m` (`PROXY`, n=143) ===');
const sShow = (lbl, sub) => { if (sub.length < 5) return; const r = sub.map((x) => -x.g0[0] - 0.24); const r20 = r.map((v) => v - (v < -10 ? 6 : 0)); console.log(`  ${lbl.padEnd(26)} | n=${String(sub.length).padStart(3)} | WR ${(r.filter(x=>x>0).length/r.length*100).toFixed(1).padStart(4)}% | avg0 ${mean(r)>=0?'+':''}${mean(r).toFixed(2)}% | avg20 ${mean(r20)>=0?'+':''}${mean(r20).toFixed(2)}%`); };
sShow('ALL SS_INV_48H', ss18);
sShow('fund >= +1bp (crowded S)', ss18.filter((x) => x.fundBps >= 1));
sShow('fund >= +2bp', ss18.filter((x) => x.fundBps >= 2));
sShow('fund < +1bp', ss18.filter((x) => x.fundBps < 1));
sShow('oi4h > 0% (OI rising)', ss18.filter((x) => x.oic > 0));
sShow('oi4h <= 0%', ss18.filter((x) => x.oic <= 0));
sShow('chg24h >= +20%', ss18.filter((x) => x.chg >= 20));
sShow('chg24h < +20%', ss18.filter((x) => x.chg < 20));
sShow('br < 55%', ss18.filter((x) => x.br < 55));
sShow('br >= 55%', ss18.filter((x) => x.br >= 55));
sShow('atrPct >= 2.0%', ss18.filter((x) => x.atrPct >= 2.0));
sShow('atrPct < 2.0%', ss18.filter((x) => x.atrPct < 2.0));

// Load 2021-2024, H1 2025, & UNSEEN 223 with FULL `SS_INV_48H` (REAL SL/gap on inverted LONG!) + `FS` + `CAP`!
async function load1h(kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const fC = new Map(), gC = new Map(), tC = new Map(), ld = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 150 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  const btcM = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
  const evs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0;
    for (let k = 48; k < kl.length - 50; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || code === 'STRONG_SHORT')) continue;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT'; // STRONG_SHORT inverted -> LONG!
      const atr = calcAtr(slc, 14) || ePx * 0.03, d = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + d : ePx - d, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      const simG = (gap, fCut = 0) => {
        let xp = ePx, cf = 0, ei = 48, q = fi + 1, isTp = false;
        const slip = gap > 0 ? 0.5 + gap : 0.2, fee = gap > 0 ? 0.50 : 0.12;
        for (let f = 1; f <= 48; f++) {
          const br = kl[k + f], bts = +br[0];
          while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
          if (isS ? +br[2] >= sl : +br[3] <= sl) { xp = isS ? Math.max(sl, +br[1]) * (1 + slip / 100) : Math.min(sl, +br[1]) * (1 - slip / 100); ei = f; break; }
          if (tp > 0 && +br[2] >= tp) { xp = tp; isTp = true; ei = f; break; }
          if (fCut > 0 && isS && cf * 100 <= -fCut) { xp = +br[4]; ei = f; break; }
          if (f === 48) xp = +br[4];
        }
        return { r: (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf : -cf) * 100 - (isTp ? (gap > 0 ? 0.45 : 0.09) : fee), exTs: +kl[k + ei][0] };
      };
      const tot = tC.get(ts) || 0;
      evs.push({ sym, ts, yr: new Date(ts).getUTCFullYear(), code, chg, qv, fundBps: fr * 1e4, atrPct: (atr / ePx) * 50, br: tot ? ((gC.get(ts) || 0) / tot) * 100 : 50, fl: tot ? ((fC.get(ts) || 0) / tot) * 100 : 0, g0: simG(0, 5), g20: simG(20, 5) });
    }
  }
  return evs.sort((a, b) => a.ts - b.ts);
}

async function loadH1_25() {
  const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }];
  const symMonths = new Map();
  for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!symMonths.has(m[1])) symMonths.set(m[1], []); symMonths.get(m[1]).push({ dir, mo: m[2] }); } }
  const syms = [...symMonths.keys()].filter((s) => symMonths.get(s).length >= 3).sort();
  const parseK = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], c = +p[4]; if (ts > 0 && c > 0) o.push([ts, +p[1], +p[2], +p[3], c, +p[5] || 0, +p[7] || 0, +p[9] || 0]); } return o; };
  const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; };
  const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of parseK(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]);
  const fC = new Map(), gC = new Map(), tC = new Map(), ld = [];
  for (let i = 0; i < syms.length; i += 12) {
    const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => {
      let kl = [], fl = [];
      for (const { dir, mo } of symMonths.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); kl.push(...parseK(kc)); fl.push(...parseF(fc)); }
      kl.sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); if (kl.length < 300) return null;
      for (let k = 96; k < kl.length; k++) { const ts = kl[k][0], chg = (kl[k][4] - kl[k - 96][4]) / Math.max(1e-12, kl[k - 96][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
      return { sym, kl, fl };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  const evs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + kl[k][6];
    let fi = 0;
    for (let k = 96; k < kl.length - 194; k++) {
      const r = kl[k], ts = r[0], cl = r[4], r24 = kl[k - 96][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = ((cl - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 96]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5], takerBuy: b[7] }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
      const bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY_MS) || 0;
      const rv = slc.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-6).map((c) => c.high)) > Math.max(...slc.slice(-12, -6).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 1.0, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || code === 'STRONG_SHORT')) continue;
      const ePx = kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT';
      const atr = calcAtr(slc, 14) || ePx * 0.015, d = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 8)), sl = isS ? ePx + d : ePx - d, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      const simG = (gap, fCut = 0) => {
        let xp = ePx, cf = 0, ei = 192, q = fi + 1, isTp = false;
        const slip = gap > 0 ? 0.5 + gap : 0.2, fee = gap > 0 ? 0.50 : 0.12;
        for (let f = 1; f <= 192; f++) {
          const br = kl[k + f], bts = br[0];
          while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
          if (isS ? br[2] >= sl : br[3] <= sl) { xp = isS ? Math.max(sl, br[1]) * (1 + slip / 100) : Math.min(sl, br[1]) * (1 - slip / 100); ei = f; break; }
          if (tp > 0 && br[2] >= tp) { xp = tp; isTp = true; ei = f; break; }
          if (fCut > 0 && isS && cf * 100 <= -fCut) { xp = br[4]; ei = f; break; }
          if (f === 192) xp = br[4];
        }
        return { r: (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf : -cf) * 100 - (isTp ? (gap > 0 ? 0.45 : 0.09) : fee), exTs: kl[k + ei][0] };
      };
      const tot = tC.get(ts) || 0;
      evs.push({ sym, ts, yr: ts < Date.UTC(2025, 3, 1) ? 'Q1' : 'Q2', code, chg, qv, fundBps: fr * 1e4, atrPct: (atr / ePx) * 100, br: tot ? ((gC.get(ts) || 0) / tot) * 100 : 50, fl: tot ? ((fC.get(ts) || 0) / tot) * 100 : 0, g0: simG(0, 5), g20: simG(20, 5) });
    }
  }
  return evs.sort((a, b) => a.ts - b.ts);
}

const [ev21, evH1, evNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  loadH1_25(),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding'))
]);

// Also check SS_INV_48H on H1 2025, 21-24, New223 directly (real SL & real G20!)
console.log('\n=== 2. `SS_INV_48H` (REAL SL & G20!) ON `2021–2024`, `H1 2025`, & `UNSEEN 223` ===');
for (const [nm, ds] of [['2021-2024', ev21], ['H1 2025', evH1], ['UNSEEN223', evNew]]) {
  const arr = dedup(ds, 'STRONG_SHORT');
  const r0 = arr.map((x) => x.g0.r), r20 = arr.map((x) => x.g20.r);
  const yrs = [...new Set(arr.map((x) => x.yr))].sort().map((y) => `${y}(n${arr.filter(a=>a.yr===y).length}):${mean(arr.filter(a=>a.yr===y).map(a=>a.g0.r)).toFixed(1)}%`).join('|');
  const fPos = arr.filter((x) => x.fundBps >= 1).map((x) => x.g0.r);
  const brLo = arr.filter((x) => x.br < 55).map((x) => x.g0.r);
  const brHi = arr.filter((x) => x.br >= 55).map((x) => x.g0.r);
  console.log(`  ${nm.padEnd(10)} | n=${String(arr.length).padStart(3)} WR ${(r0.filter(x=>x>0).length/Math.max(1,r0.length)*100).toFixed(1)}% avg0 ${mean(r0)>=0?'+':''}${mean(r0).toFixed(2)}% avg20 ${mean(r20)>=0?'+':''}${mean(r20).toFixed(2)}% | f≥1bp:${mean(fPos).toFixed(1)}% | br<55:${mean(brLo).toFixed(1)}% br≥55:${mean(brHi).toFixed(1)}% | ${yrs}`);
}

function runGeneric(evs, cfg, is18m, gap = 0) {
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), trs = 0;
  const closed = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (d >= 15) brk = true; else if (d <= 7.5) brk = false; cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); closed.push(t); open.splice(i, 1); } };
  for (const e of evs) {
    fl(e.ts);
    const isF = e.code === 'FLIP_SHORT' && e.fundBps < 0;
    const isC = e.code === 'CAPITULATION_FLIP' && (is18m ? e.oic < 0 : true);
    const isSS = cfg.ssPct > 0 && e.code === 'STRONG_SHORT' && (cfg.ssMinFund == null || e.fundBps >= cfg.ssMinFund) && (cfg.ssMaxBr == null || e.br < cfg.ssMaxBr) && (cfg.ssMinChg == null || e.chg >= cfg.ssMinChg);
    if (!isF && !isC && !isSS) continue;
    if (isF && cfg.skipFsFl && e.fl >= cfg.skipFsFl) continue;
    if (isC && e.br >= 55) continue;
    if (isC && e.fl < 50) continue;
    if (isC && e.chg > -20) continue;
    if (act.has(e.sym) || (cd.get(e.sym) || 0) > e.ts || open.length >= cfg.maxOpen) continue;
    const frac = isC ? cfg.capPct : (isSS ? cfg.ssPct : cfg.fsPct);
    const m = eq * frac * (brk ? 0.5 : 1);
    if (eq - open.reduce((s, o) => s + o.m, 0) < m || m < 10) continue;
    let r, exTs;
    if (is18m) {
      if (isSS) { const b = -e.g0[0] - 0.24; r = Math.max(-50, Math.min(100, b - (gap > 0 && b < -10 ? gap * 0.3 : 0))); exTs = e.g0[1]; }
      else if (cfg.pass25 && gap === 0 && e.p25) { r = e.p25[0]; exTs = e.p25[1]; }
      else { r = gap === 0 ? e.g0[0] : e.g20[0]; exTs = gap === 0 ? e.g0[1] : e.g20[1]; if (isF && e.g0[3] && e.g0[3][1] < exTs) { r = e.g0[3][0] - (gap > 0 ? 0.38 : 0); exTs = e.g0[3][1]; } }
    } else {
      const o = gap === 0 ? e.g0 : e.g20; r = o.r; exTs = o.exTs;
    }
    trs++; act.add(e.sym); open.push({ sym: e.sym, yr: is18m ? e.era : e.yr, exTs, m, pnl: Math.max(-m, m * (r / 100)) });
  }
  fl(1e15);
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex5 = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  const yrs = [...new Set(closed.map((t) => t.yr))].sort().map((y) => `${String(y).slice(-2)}:${closed.filter((t) => t.yr === y).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join('|');
  return { eq, dd, ex5, trs, yrs };
}

console.log('\n=== 3. `APEX_V3` FULL `4`-DATASET LIMIT FRONTIER (`G0 / G20`, `113.94M` REAL `1m` + `21–24` + `H1_25` + `New223`!) ===');
console.log(`${'Config (<=1.0x strict)'.padEnd(32)} | ${'18M_1m G0/G20 (DD,x5)'.padEnd(23)} | ${'21-24 G0/G20 (DD,22)'.padEnd(22)} | ${'H1_25 G0/G20'.padEnd(14)} | New223 G0/G20`);
for (const [nm, cfg] of [
  ['APEX_V2 (5/5, noSS, noSkip)',     { maxOpen: 20, fsPct: 0.05, capPct: 0.05, ssPct: 0 }],
  ['V3a: +skipFS50',                  { maxOpen: 20, fsPct: 0.05, capPct: 0.05, ssPct: 0, skipFsFl: 50 }],
  ['V3b: +skipFS50 +SS 2.5%',         { maxOpen: 20, fsPct: 0.05, capPct: 0.05, ssPct: 0.025, skipFsFl: 50 }],
  ['V3c: +skipFS50 +SS 5.0%',         { maxOpen: 20, fsPct: 0.05, capPct: 0.05, ssPct: 0.05,  skipFsFl: 50 }],
  ['V3d: +skipFS50 +SS 5% +PASS25',   { maxOpen: 20, fsPct: 0.05, capPct: 0.05, ssPct: 0.05,  skipFsFl: 50, pass25: true }],
  ['V3e: SS f>=1bp + 5/5/5',          { maxOpen: 20, fsPct: 0.05, capPct: 0.05, ssPct: 0.05,  skipFsFl: 50, ssMinFund: 1 }],
  ['V3f: SS br<55 + 5/5/5',           { maxOpen: 20, fsPct: 0.05, capPct: 0.05, ssPct: 0.05,  skipFsFl: 50, ssMaxBr: 55 }],
  ['V3g: 10s (FS5/CAP10/SS5)',        { maxOpen: 10, fsPct: 0.05, capPct: 0.10, ssPct: 0.05,  skipFsFl: 50, pass25: true }],
  ['V3h: 10s (FS10/CAP10/SS5)',       { maxOpen: 10, fsPct: 0.10, capPct: 0.10, ssPct: 0.05,  skipFsFl: 50, pass25: true }],
  ['V3i: 10s (FS10/CAP10/SS10)',      { maxOpen: 10, fsPct: 0.10, capPct: 0.10, ssPct: 0.10,  skipFsFl: 50, pass25: true }]
]) {
  const m0 = runGeneric(e18, cfg, true, 0), m20 = runGeneric(e18, cfg, true, 20);
  const a0 = runGeneric(ev21, cfg, false, 0), a20 = runGeneric(ev21, cfg, false, 20);
  const h0 = runGeneric(evH1, cfg, false, 0), h20 = runGeneric(evH1, cfg, false, 20);
  const n0 = runGeneric(evNew, cfg, false, 0), n20 = runGeneric(evNew, cfg, false, 20);
  const y22 = /22:([-\d]+)/.exec(a0.yrs)?.[1] || '0';
  console.log(`${nm.padEnd(32)} | $${m0.eq.toFixed(0).padStart(4)}/$${m20.eq.toFixed(0).padStart(4)}(${m0.dd.toFixed(0).padStart(2)}%,x${m0.ex5.toFixed(0).padStart(4)}) | $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)}(${a0.dd.toFixed(0).padStart(2)}%,22:${y22}) | $${h0.eq.toFixed(0).padStart(4)}/$${h20.eq.toFixed(0).padStart(4)} | $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}`);
}
