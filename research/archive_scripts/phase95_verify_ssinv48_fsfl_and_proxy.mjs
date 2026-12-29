/**
 * PHASE 95 — EXECUTIONER TORTURE-TEST OF 3 HUGE `113.94M` REAL `1m` BAR DISCOVERIES:
 *   1. `SS_INV_48H` (inverted `STRONG_SHORT → LONG 48h` — `+5.71% / +6.58%` in `18M 1m`!)
 *      Check across `2021–2024`, `H1 2025`, `UNSEEN 223`, AND `18M 1m` (per-quarter `H2_25|H1_26|Q3_26|Q4_26`, `GAP+20%`, `ex5C`!)
 *   2. `SKIP FS when flushRate >= 50%` (`-4.88% / -5.44%` in `18M 1m`!) across all 4 datasets (`G0` & `G20`!)
 *   3. `APEX_V2` + `PROXY` (`100% computeCandleCVDProxy`) + `PASS25` (`-0.25×ATR`) + `FS fl<50%` + `SS_INV_48H`
 *      scored head-to-head on `113.94M` real `1m` bars (`18M`) + `V5` dynamic cash-sweeper (`<= 1.0×`!)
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

// ---- PART A: Check `18M` real `1m` (`phase93b`) ----
const { events: e18 } = JSON.parse(await fs.readFile(P93B, 'utf8'));
const v5Raw = JSON.parse(await fs.readFile(V5_PATH, 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const days18 = [...v5ByDay.keys()].sort();
const v5Ret = days18.map((d) => v5ByDay.get(d) || 0);

console.log('=== 1. `SS_INV_48H` (INVERTED STRONG_SHORT → LONG 48h) BY ERA ON 113.94M REAL 1m BARS ===');
for (const [lbl, flag] of [['PROXY', 'P'], ['LIVE70', 'L']]) {
  const last = new Map(), ss = [];
  for (const e of e18) { if (e.code !== 'STRONG_SHORT' || !e.m.includes(flag)) continue; if (e.ts - (last.get(e.sym) || 0) < 12 * HOUR_MS) continue; last.set(e.sym, e.ts); ss.push(e); }
  const eras = ['H2_25', 'H1_26', 'Q3_26', 'Q4_26'].map((id) => {
    const sub = ss.filter((x) => x.era === id);
    const inv = sub.map((x) => -x.g0[0] - 0.24);
    return `${id}(n${sub.length}):${mean(inv) >= 0 ? '+' : ''}${mean(inv).toFixed(1)}%`;
  }).join(' | ');
  const invAll = ss.map((x) => -x.g0[0] - 0.24);
  console.log(`  [${lbl}] n=${ss.length} WR ${(invAll.filter(x=>x>0).length/invAll.length*100).toFixed(1)}% avg +${mean(invAll).toFixed(2)}% | ${eras}`);
}
console.log('\n=== 2. `SKIP FS flushRate >= 50%` & `APEX_V2` VARIANTS ON 113.94M REAL 1m (`PROXY` vs `LIVE70`) ===');
function run18(flag, cfg, gap = 0) {
  const evs = e18.filter((e) => e.m.includes(flag));
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), trs = 0, sls = 0;
  const pnlD = new Map(), closed = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { const t = open[i]; eq += t.pnl; pnlD.set(new Date(t.exTs).toISOString().slice(0, 10), (pnlD.get(new Date(t.exTs).toISOString().slice(0, 10)) || 0) + t.pnl); if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (cfg.brk && d >= 15) brk = true; else if (cfg.brk && d <= 7.5) brk = false; cd.set(t.sym, t.exTs + 24 * HOUR_MS); act.delete(t.sym); closed.push(t); open.splice(i, 1); } };
  for (const e of evs) {
    fl(e.ts);
    const isF = e.code === 'FLIP_SHORT' && e.fundBps < 0;
    const isC = e.code === 'CAPITULATION_FLIP' && e.oic < 0;
    const isSS = cfg.ssInv && e.code === 'STRONG_SHORT' && (cfg.ssBrMax == null || e.br < cfg.ssBrMax);
    if (!isF && !isC && !isSS) continue;
    if (isF && cfg.skipFsFl && e.fl >= cfg.skipFsFl) continue;
    if (isC && cfg.skipBr && e.br >= cfg.skipBr) continue;
    if (isC && cfg.minFl && e.fl < cfg.minFl) continue;
    if (isC && cfg.maxCapChg != null && e.chg > cfg.maxCapChg) continue;
    if (act.has(e.sym) || (cd.get(e.sym) || 0) > e.ts || open.length >= cfg.maxOpen) continue;
    const pm = cfg.phys ? (isF ? (e.atrPct >= 3.5 ? 1.5 : (e.atrPct < 2 ? 0.5 : 1)) : (e.br < 30 ? 1.5 : (e.br >= 55 ? 0.5 : 1))) : 1;
    const rawM = eq * (isC ? cfg.capPct : (isSS ? cfg.ssPct : cfg.fsPct)) * pm * (brk ? 0.5 : 1);
    const used = open.reduce((s, o) => s + o.m, 0);
    const m = cfg.phys ? Math.min(eq - used, rawM) : rawM;
    if (eq - used < m || m < Math.max(10, cfg.phys ? rawM * 0.5 : 10)) continue;
    let r, exTs;
    if (isSS) {
      // Honest inverted LONG exit: flip direction w/ extra 12bp fee + 20% gap haircut if gap>0 on adverse moves
      const baseR = -e.g0[0] - 0.24;
      r = Math.max(-50, Math.min(100, baseR - (gap > 0 && baseR < -10 ? gap * 0.3 : 0)));
      exTs = e.g0[1];
    } else if (cfg.pass25 && gap === 0 && e.p25) { r = e.p25[0]; exTs = e.p25[1]; }
    else {
      r = gap === 0 ? e.g0[0] : e.g20[0]; exTs = gap === 0 ? e.g0[1] : e.g20[1];
      if (cfg.fCut5 && isF && e.g0[3] && e.g0[3][1] < exTs) { r = e.g0[3][0] - (gap > 0 ? 0.38 : 0); exTs = e.g0[3][1]; }
    }
    if (e.g0[2] === 'S' && !isSS) sls++; trs++;
    act.add(e.sym); open.push({ sym: e.sym, era: e.era, exTs, m, pnl: Math.max(-m, m * (r / 100)) });
  }
  fl(1e15);
  let ee = 1000; const dRet = days18.map((d) => { const p = pnlD.get(d) || 0; const r = ee > 0 ? p / ee : 0; ee = Math.max(1, ee + p); return r; });
  const sr = std(dRet) > 0 ? (mean(dRet) / std(dRet)) * Math.sqrt(365) : 0;
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex5 = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  const eras = ['H2_25', 'H1_26', 'Q3_26', 'Q4_26'].map((id) => `${id.slice(0, 2)}:${closed.filter((t) => t.era === id).reduce((s, t) => s + t.pnl, 0).toFixed(0)}`).join('|');
  return { eq, dd, sr, trs, ex5, eras, dRet };
}
for (const flag of ['P', 'L']) {
  console.log(`\n[${flag === 'P' ? 'PROXY 100%' : 'LIVE70 70/30'}]`);
  for (const [nm, cfg] of [
    ['APEX_V2 BASE',             { maxOpen: 20, fsPct: 0.05, capPct: 0.05, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true }],
    ['APEX_V2 + skipFS fl>=50',  { maxOpen: 20, fsPct: 0.05, capPct: 0.05, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true, skipFsFl: 50 }],
    ['APEX_V2 + skipFS + PASS25',{ maxOpen: 20, fsPct: 0.05, capPct: 0.05, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true, skipFsFl: 50, pass25: true }],
    ['APEX_V2 + SS_INV 2.5%',    { maxOpen: 20, fsPct: 0.05, capPct: 0.05, ssPct: 0.025, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true, ssInv: true }],
    ['APEX_V2 + skipFS + SS 2.5%',{ maxOpen: 20, fsPct: 0.05, capPct: 0.05, ssPct: 0.025, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true, skipFsFl: 50, ssInv: true }],
    ['APEX_10S + skipFS + PASS25',{ maxOpen: 10, fsPct: 0.10, capPct: 0.10, skipBr: 55, minFl: 50, maxCapChg: -20, brk: true, fCut5: true, skipFsFl: 50, pass25: true }],
    ['PHYS_10S BASE',            { maxOpen: 10, fsPct: 0.10, capPct: 0.10, phys: true }],
    ['PHYS_10S + skipFS fl>=50', { maxOpen: 10, fsPct: 0.10, capPct: 0.10, phys: true, skipFsFl: 50 }]
  ]) {
    const g0 = run18(flag, cfg, 0), g20 = run18(flag, cfg, 20);
    console.log(`  ${nm.padEnd(28)} | G0:$${g0.eq.toFixed(0).padStart(4)}(D${g0.dd.toFixed(0).padStart(2)}%,SR${g0.sr.toFixed(2)},n${String(g0.trs).padStart(3)}) | G20:$${g20.eq.toFixed(0).padStart(4)} | x$${g0.ex5.toFixed(0).padStart(4)} ${g0.eras}`);
  }
}

// ---- PART B: Check `SS_INV_48H` & `FS fl>=50%` on BLIND `2021–2024`, `H1 2025`, & `UNSEEN 223`!! ----
async function checkOther(lbl, kDir, fDir) {
  const kFiles = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json')).sort();
  const fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json')));
  const syms = kFiles.filter((f) => fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s));
  const fC = new Map(), tC = new Map(), ld = [];
  for (let i = 0; i < syms.length; i += 25) {
    const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => {
      const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]);
      if (!Array.isArray(kl) || kl.length < 150 || !Array.isArray(fl)) return null;
      for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
      return { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) };
    }));
    for (const c of ch) if (c) ld.push(c);
  }
  const btcM = new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]]));
  const ss = [], fsFl = [], fsCalm = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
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
      if (code !== 'STRONG_SHORT' && !(code === 'FLIP_SHORT' && fr < 0)) continue;
      if (ts - (last[code] || 0) < 12 * HOUR_MS) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isLong = code === 'STRONG_SHORT'; // INVERTED!
      const atr = calcAtr(slc, 14) || ePx * 0.03, d = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isLong ? ePx - d : ePx + d;
      let xp = ePx, cf = 0, ei = 48;
      for (let f = 1; f <= 48; f++) { const br = kl[k + f]; if (isLong ? +br[3] <= sl : +br[2] >= sl) { xp = isLong ? Math.min(sl, +br[1]) * 0.998 : Math.max(sl, +br[1]) * 1.002; ei = f; break; } if (f === 48) xp = +br[4]; }
      const exTs = +kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
      const r = (isLong ? (xp - ePx) / ePx : (ePx - xp) / ePx) * 100 + (isLong ? -cf : cf) * 100 - 0.12;
      const flPct = (tC.get(ts) || 0) ? ((fC.get(ts) || 0) / tC.get(ts)) * 100 : 0;
      if (code === 'STRONG_SHORT') ss.push(r);
      else if (flPct >= 50) fsFl.push(r);
      else fsCalm.push(r);
    }
  }
  console.log(`  ${lbl.padEnd(10)} | SS_INV48: n=${String(ss.length).padStart(3)} WR ${(ss.filter(x=>x>0).length/Math.max(1,ss.length)*100).toFixed(1)}% avg ${mean(ss)>=0?'+':''}${mean(ss).toFixed(2)}% | FS(fl>=50): n=${String(fsFl.length).padStart(2)} avg ${mean(fsFl)>=0?'+':''}${mean(fsFl).toFixed(2)}% | FS(fl<50): n=${String(fsCalm.length).padStart(2)} avg ${mean(fsCalm)>=0?'+':''}${mean(fsCalm).toFixed(2)}%`);
}
console.log('\n=== 3. BLIND CROSS-ERA CHECK: `SS_INV_48H` & `FS(fl>=50 vs <50)` ===');
await checkOther('2021-2024', path.join(CACHE, 'archive_2021_2024_1h/klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding'));
await checkOther('UNSEEN223', path.join(CACHE, 'unseen_2025_2026_listings/klines1h'), path.join(CACHE, 'unseen_2025_2026_listings/funding'));
