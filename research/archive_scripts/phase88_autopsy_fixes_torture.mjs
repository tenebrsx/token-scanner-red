/**
 * PHASE 88 — TORTURE-TEST EVERY `PHASE 85` AUTOPSY FIX ACROSS `2021–2024`, BLIND `H1 2025`, & `UNSEEN 223`!
 *
 * Tests strictly causally under BOTH `G0` AND `G20` (`GAP+20%`!):
 *   FIX 1: `FS chg24h > 0` (stop shorting coins already down -8%..-33% like XMR/GRIFFAIN/FUSDT!)
 *   FIX 2: `FS` funding-bleed circuit breaker (`entry fundBps >= -10/-15bp` AND in-trade `cumFundBleed >= 3% / 5%`!)
 *   FIX 3: Fix `99.1%` idle cash & upside-down sizing (`CAP PF 2.8–9.4` at `2.5%` vs `FS PF 1.1–2.0` at `5%`!)
 *          Test `FS/CAP` = `5/2.5` (base), `5/5`, `5/10`, `10/10`, `10/5` (all strictly `<= 1.0x` gross!)
 *   FIX 4: Repeat-symbol cooldown (`Cd24h` vs `Cd72h` vs `Cd7d`)
 *   FIX 5: `CAP` `15m` passive limit (`-0.25×ATR` first-bar trade-through vs next-open taker) full `48h` test on `H1 2025`!
 *   COMBO: Best survivor combining `FIX 1 + FIX 2 + FIX 3` checked year-by-year (`2021..2026`), `DD`, `ex5C`, `G0/G10/G20`!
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

function simTrade(kl, k, fi, fl, ePx, isS, sl, tp, ts, stepBars, gap = 0, fundBleedCutPct = 0, passOffAtr = 0, atr = 0) {
  let fillPx = ePx, entryFee = 0.05;
  if (passOffAtr > 0 && atr > 0) {
    const limPx = isS ? ePx + atr * passOffAtr : ePx - atr * passOffAtr;
    const b1 = kl[k + 1];
    const hit = isS ? +b1[2] > limPx : +b1[3] < limPx;
    if (hit) { fillPx = limPx; entryFee = 0.02; }
    else { fillPx = +b1[4]; entryFee = 0.05; }
  }
  const lim = 48 * stepBars;
  let xp = fillPx, cf = 0, ei = lim, isTp = false, q = fi + 1;
  const fExit = gap > 0 ? 0.45 : (entryFee + 0.05);
  for (let f = 1; f <= lim && k + f < kl.length; f++) {
    const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
    while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
    if (isS ? h >= sl : l <= sl) {
      xp = isS ? Math.max(sl, o) * (1 + (gap > 0 ? 0.5 + gap : 0.2) / 100) : Math.min(sl, o) * (1 - (gap > 0 ? 0.5 + gap : 0.2) / 100);
      ei = f; break;
    }
    if (tp > 0 && h >= tp) { xp = tp; isTp = true; ei = f; break; }
    const fDir = isS ? cf * 100 : -cf * 100;
    if (fundBleedCutPct > 0 && fDir <= -fundBleedCutPct) { xp = c; ei = f; break; }
    if (f === lim) xp = c;
  }
  const exTs = +kl[Math.min(kl.length - 1, k + ei)][0];
  const priceR = (isS ? (fillPx - xp) / fillPx : (xp - fillPx) / fillPx) * 100;
  const fundR = isS ? cf * 100 : -cf * 100;
  const feeR = isTp ? (gap > 0 ? 0.45 : entryFee + 0.02) : (gap > 0 ? 0.50 : fExit + 0.02);
  return { r: priceR + fundR - feeR, exitTs: exTs };
}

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
      const tot = tCnt.get(ts) || 0;
      evs.push({
        sym, ts, yr: new Date(ts).getUTCFullYear(), code, isC: !isS, chg, qv, fundBps: fr * 1e4,
        br: tot ? ((gCnt.get(ts) || 0) / tot) * 100 : 50,
        fl: tot ? ((fCnt.get(ts) || 0) / tot) * 100 : 0,
        g0: simTrade(kl, k, fi, fl, ePx, isS, sl, tp, ts, 1, 0, 0),
        g20: simTrade(kl, k, fi, fl, ePx, isS, sl, tp, ts, 1, 20, 0),
        fb3: simTrade(kl, k, fi, fl, ePx, isS, sl, tp, ts, 1, 0, 3),
        fb3g20: simTrade(kl, k, fi, fl, ePx, isS, sl, tp, ts, 1, 20, 3),
        fb5: simTrade(kl, k, fi, fl, ePx, isS, sl, tp, ts, 1, 0, 5)
      });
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
      const tot = tCnt.get(ts) || 0;
      evs.push({
        sym, ts, yr: ts < Date.UTC(2025, 3, 1) ? 'Q1' : 'Q2', code, isC: !isS, chg, qv, fundBps: fr * 1e4,
        br: tot ? ((gCnt.get(ts) || 0) / tot) * 100 : 50,
        fl: tot ? ((fCnt.get(ts) || 0) / tot) * 100 : 0,
        g0: simTrade(kl, k, fi, fl, ePx, isS, sl, tp, ts, 4, 0, 0),
        g20: simTrade(kl, k, fi, fl, ePx, isS, sl, tp, ts, 4, 20, 0),
        fb3: simTrade(kl, k, fi, fl, ePx, isS, sl, tp, ts, 4, 0, 3),
        fb3g20: simTrade(kl, k, fi, fl, ePx, isS, sl, tp, ts, 4, 20, 3),
        fb5: simTrade(kl, k, fi, fl, ePx, isS, sl, tp, ts, 4, 0, 5),
        pass25: simTrade(kl, k, fi, fl, ePx, isS, sl, tp, ts, 4, 0, 0, 0.25, atr)
      });
    }
  }
  return evs;
}

const [ev21, evH1, evNew] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  loadH1_25(),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding'))
]);

function run(evs, cfg, ok) {
  const byTs = new Map(); for (const e of evs) { if (!byTs.has(e.ts)) byTs.set(e.ts, []); byTs.get(e.ts).push(e); }
  const tsList = [...byTs.keys()].sort((a, b) => a - b);
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), closed = [];
  const cdMs = (cfg.cdHrs || 24) * HOUR_MS;
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (d >= 15) brk = true; else if (d <= 7.5) brk = false; cd.set(t.sym, t.exitTs + cdMs); act.delete(t.sym); closed.push(t); open.splice(i, 1); } };
  for (const ts of tsList) {
    fl(ts);
    const batch = byTs.get(ts).sort((a, b) => cfg.rank === 'chg' ? a.chg - b.chg : b.qv - a.qv);
    for (const e of batch) {
      if (e.isC) {
        if (e.br >= 55) continue;
        if (cfg.minFl > 0 && e.fl < cfg.minFl) continue;
        if (cfg.maxCapChg !== null && cfg.maxCapChg !== undefined && e.chg > cfg.maxCapChg) continue;
      } else {
        if (cfg.fsChgMin !== undefined && e.chg < cfg.fsChgMin) continue;
        if (cfg.fsFundMin !== undefined && e.fundBps < cfg.fsFundMin) continue;
      }
      if (act.has(e.sym) || (cd.get(e.sym) || 0) > ts || open.length >= (cfg.maxOpen || 20)) continue;
      const frac = (e.isC ? (cfg.capPct ?? 0.025) : (cfg.fsPct ?? 0.05)) * (brk ? 0.5 : 1.0);
      const m = eq * frac;
      if (eq - open.reduce((s, o) => s + o.m, 0) < m || m < 10) continue;
      const o = e[ok] || e.g0; act.add(e.sym); open.push({ sym: e.sym, yr: e.yr, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)) });
    }
  }
  fl(1e15);
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex5 = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  const yrs = [...new Set(closed.map(t=>t.yr))].sort().map(y=>`${y}:${closed.filter(t=>t.yr===y).reduce((s,t)=>s+t.pnl,0).toFixed(0)}`).join('|');
  return { eq, dd, ex5, n: closed.length, yrs };
}

console.log('=== FIX 1 & 2 ON `FLIP_SHORT` ALONE (ZERO `CAP`, `5%`/SLOT, `20s`) ===');
for (const [nm, cfg] of [
  ['FS BASE (all chg, f<0)',       { fsPct: 0.05, capPct: 0, minFl: 999 }],
  ['FS chg24h > 0% (pumps only!)', { fsPct: 0.05, capPct: 0, minFl: 999, fsChgMin: 0 }],
  ['FS chg24h >= +8%',             { fsPct: 0.05, capPct: 0, minFl: 999, fsChgMin: 8 }],
  ['FS fundBps >= -15bp',          { fsPct: 0.05, capPct: 0, minFl: 999, fsFundMin: -15 }],
  ['FS fundBps >= -10bp',          { fsPct: 0.05, capPct: 0, minFl: 999, fsFundMin: -10 }],
  ['FS chg>0 + fund>=-15bp',       { fsPct: 0.05, capPct: 0, minFl: 999, fsChgMin: 0, fsFundMin: -15 }],
  ['FS cumFundBleedCut 3%',        { fsPct: 0.05, capPct: 0, minFl: 999, ok: 'fb3' }],
  ['FS cumFundBleedCut 5%',        { fsPct: 0.05, capPct: 0, minFl: 999, ok: 'fb5' }],
  ['FS PASSIVE -.25×ATR (H1_25)',  { fsPct: 0.05, capPct: 0, minFl: 999, ok: 'pass25' }]
]) {
  const ok = cfg.ok || 'g0';
  const a = run(ev21, cfg, ok), h = run(evH1, cfg, ok), n = run(evNew, cfg, ok);
  console.log(`  ${nm.padEnd(28)} | 21-24:$${a.eq.toFixed(0).padStart(4)}(D${a.dd.toFixed(1).padStart(4)}%,n${String(a.n).padStart(3)}) | H1:$${h.eq.toFixed(0).padStart(4)}(D${h.dd.toFixed(1).padStart(4)}%,n${String(h.n).padStart(3)}) | New:$${n.eq.toFixed(0).padStart(4)}(D${n.dd.toFixed(1).padStart(4)}%,n${String(n.n).padStart(3)})`);
}

console.log('\n=== FIX 3 & 4 + COMBO: `APEX F50D20` UPSIDE-DOWN SIZING, COOLDOWN, `FS chg>0`, `fundCut 3%` ===');
console.log(`${'Config'.padEnd(32)} | ${'21-24 G0/G20 (DD,ex5)'.padEnd(25)} | ${'H1_25 G0/G20 (DD,Q1/Q2)'.padEnd(26)} | New223 G0/G20 (DD)`);
for (const [nm, cfg] of [
  ['BASE APEX (5% FS / 2.5% CAP)',   { minFl: 50, maxCapChg: -20, rank: 'chg', fsPct: 0.05, capPct: 0.025, maxOpen: 20 }],
  ['APEX + FS chg>0%',               { minFl: 50, maxCapChg: -20, rank: 'chg', fsPct: 0.05, capPct: 0.025, maxOpen: 20, fsChgMin: 0 }],
  ['APEX + FS fundCut3%',            { minFl: 50, maxCapChg: -20, rank: 'chg', fsPct: 0.05, capPct: 0.025, maxOpen: 20, ok0: 'fb3', ok20: 'fb3g20' }],
  ['APEX + Cd72h',                   { minFl: 50, maxCapChg: -20, rank: 'chg', fsPct: 0.05, capPct: 0.025, maxOpen: 20, cdHrs: 72 }],
  ['APEX CAP=5% / FS=5% (20s)',      { minFl: 50, maxCapChg: -20, rank: 'chg', fsPct: 0.05, capPct: 0.05, maxOpen: 20 }],
  ['APEX CAP=10% / FS=5% (10s<=1x)', { minFl: 50, maxCapChg: -20, rank: 'chg', fsPct: 0.05, capPct: 0.10, maxOpen: 10 }],
  ['APEX CAP=10% / FS=10% (10s)',    { minFl: 50, maxCapChg: -20, rank: 'chg', fsPct: 0.10, capPct: 0.10, maxOpen: 10 }],
  ['APEX10 + FS chg>0 + fCut3%',     { minFl: 50, maxCapChg: -20, rank: 'chg', fsPct: 0.05, capPct: 0.10, maxOpen: 10, fsChgMin: 0, ok0: 'fb3', ok20: 'fb3g20' }],
  ['APEX10/10 + FS chg>0 + fCut3%',  { minFl: 50, maxCapChg: -20, rank: 'chg', fsPct: 0.10, capPct: 0.10, maxOpen: 10, fsChgMin: 0, ok0: 'fb3', ok20: 'fb3g20' }],
  ['F50 + CAP=5%/FS=5% + chg>0',     { minFl: 50, maxCapChg: null, rank: 'chg', fsPct: 0.05, capPct: 0.05, maxOpen: 20, fsChgMin: 0 }],
  ['SAFE20S_F50 + FS chg>0 + fCut3', { minFl: 50, maxCapChg: null, rank: 'chg', fsPct: 0.05, capPct: 0.025, maxOpen: 20, fsChgMin: 0, ok0: 'fb3', ok20: 'fb3g20' }],
  ['PASSIVE -.25ATR (H1_25 APEX)',   { minFl: 50, maxCapChg: -20, rank: 'chg', fsPct: 0.05, capPct: 0.025, maxOpen: 20, ok0: 'pass25', ok20: 'g20' }]
]) {
  const k0 = cfg.ok0 || 'g0', k20 = cfg.ok20 || 'g20';
  const a0 = run(ev21, cfg, k0), a20 = run(ev21, cfg, k20);
  const h0 = run(evH1, cfg, k0), h20 = run(evH1, cfg, k20);
  const n0 = run(evNew, cfg, k0), n20 = run(evNew, cfg, k20);
  console.log(`${nm.padEnd(32)} | $${a0.eq.toFixed(0).padStart(4)}/$${a20.eq.toFixed(0).padStart(4)}(${a0.dd.toFixed(0).padStart(2)}%,x${a0.ex5.toFixed(0).padStart(3)}) | $${h0.eq.toFixed(0).padStart(4)}/$${h20.eq.toFixed(0).padStart(4)}(${h0.dd.toFixed(0).padStart(2)}%,${h0.yrs}) | $${n0.eq.toFixed(0).padStart(4)}/$${n20.eq.toFixed(0).padStart(4)}(${n0.dd.toFixed(0)}%)`);
}
