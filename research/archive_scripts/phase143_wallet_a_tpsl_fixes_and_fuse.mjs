/**
 * PHASE 143 — TEST ALL `4` `WALLET A` `TP/SL` LEAK FIXES (`phase140b`) ACROSS
 *             `2021–2024` (`1h`), `H1 2025` (`1h`), AND `18M` (`1m` REAL BARS!)
 *             + FUSE WITH `686`-COIN `5.9Y` `M10` (`phase142_686c_5_9y_series.json`)!
 *
 * ZERO lookahead, ZERO overlap leak (`maxExp === 1.0000×, leakD === 0`), TRUE daily MTM!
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
const SCRATCH = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch';
const MOD = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_monitor_v2.json', 'utf8'));
const { trades: raw18 } = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase97_1m_monitor_data.json'), 'utf8'));
const m10s = JSON.parse(await fs.readFile(path.join(SCRATCH, 'phase142_686c_5_9y_series.json'), 'utf8'));
const DAY = 86_400_000, HOUR = 3_600_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function unzipCsv(fp) { try { const { stdout } = await execFileAsync('unzip', ['-p', fp], { maxBuffer: 64 * 1024 * 1024 }); return stdout; } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function predV2(t, s) { const slDist = Math.max(2, t.e.slDistPct ?? Math.min(50, Math.max(2, t.e.atrPct * 8))); const vec = [s[0] / 2880, clamp(s[13] / slDist, 0, 1.5), clamp(s[1] / slDist, -1.5, 3), clamp(s[2] / slDist, 0, 4), s[15], s[16]]; let z = MOD.b0; for (let i = 0; i < MOD.w.length; i++) z += clamp((vec[i] - MOD.mu[i]) / MOD.sd[i], -4, 4) * MOD.w[i]; return sig(z); }
function pr(lbl, rs, ds) {
  let e = 10000, pk = 10000, dd = 0; for (const r of rs) { e *= Math.max(0.01, 1 + r); pk = Math.max(pk, e); dd = Math.max(dd, (pk - e) / pk * 100); }
  const cagr = ((e / 10000) ** (365 / rs.length) - 1) * 100, sr = std(rs) > 0 ? mean(rs) / std(rs) * Math.sqrt(365) : 0;
  const h1 = [], h2 = []; for (let i = 0; i < ds.length; i++) (ds[i] < '2024-01-01' ? h1 : h2).push(rs[i]);
  const sH = (arr) => { let x = 1, p = 1, d = 0; for (const r of arr) { x *= Math.max(0.01, 1 + r); p = Math.max(p, x); d = Math.max(d, (p - x) / p * 100); } return { d, sr: std(arr) > 0 ? mean(arr) / std(arr) * Math.sqrt(365) : 0 }; };
  const a1 = sH(h1), a2 = sH(h2), wD = (Math.min(...rs) * 100).toFixed(1) + '%';
  const yr = [2021, 2022, 2023, 2024, 2025, 2026].map((y) => { let x = 1; for (let i = 0; i < ds.length; i++) if (ds[i].startsWith(String(y))) x *= Math.max(0.01, 1 + rs[i]); return `${String(y).slice(2)}:${((x - 1) * 100).toFixed(0)}%`; }).join(' ');
  console.log(`  ${lbl.padEnd(36)} | $${e.toFixed(0).padStart(8)} | ${cagr.toFixed(0).padStart(3)}% | DD${dd.toFixed(1).padStart(4)}% | SR${sr.toFixed(2).padStart(5)} | Cal${(dd > 0 ? cagr / dd : 0).toFixed(2).padStart(4)} wD:${wD.padStart(6)} | H1:${a1.sr.toFixed(2)}/D${a1.d.toFixed(0)} H2:${a2.sr.toFixed(2)}/D${a2.d.toFixed(0)} | ${yr}`);
}

// Load Wallet A trades cleanly one era at a time (low RAM!)
async function extractFromLd(ld, btcM, era) {
  const fC = new Map(), gC = new Map(), tC = new Map();
  for (const { kl } of ld) for (let k = 24; k < kl.length; k++) { const ts = +kl[k][0], chg = (+kl[k][4] - +kl[k - 24][4]) / Math.max(1e-12, +kl[k - 24][4]) * 100; tC.set(ts, (tC.get(ts) || 0) + 1); if (chg > 0) gC.set(ts, (gC.get(ts) || 0) + 1); if (chg <= -8) fC.set(ts, (fC.get(ts) || 0) + 1); }
  const flAt = (ts) => (tC.get(ts) ? (fC.get(ts) || 0) / tC.get(ts) * 100 : 0), brAt = (ts) => (tC.get(ts) ? (gC.get(ts) || 0) / tC.get(ts) * 100 : 50), trs = [];
  for (const { sym, kl, fl } of ld) {
    const qvP = new Float64Array(kl.length + 1); for (let k = 0; k < kl.length; k++) qvP[k + 1] = qvP[k] + (+kl[k][6] || +kl[k][5] * +kl[k][4] || 0);
    let fi = 0; const last = {};
    for (let k = 48; k < kl.length - 74; k++) {
      const ts = +kl[k][0], cl = +kl[k][4], r24 = +kl[k - 24][4]; if (!(cl > 0 && r24 > 0)) continue;
      const chg = (cl - r24) / r24 * 100, qv = qvP[k + 1] - qvP[k + 1 - 24]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      while (fi + 1 < fl.length && fl[fi + 1].t <= ts) fi++;
      const fr = fl.length && fl[fi].t <= ts ? fl[fi].r : 0;
      const slc = []; for (let j = k - 48; j <= k; j++) { const b = kl[j]; slc.push({ time: +b[0], open: +b[1], high: +b[2], low: +b[3], close: +b[4], volume: +b[5] || 0 }); }
      const cvd = computeCandleCVDProxy(slc, 10).normalizedSlope, bn = btcM.get(ts) || 0, b24 = btcM.get(ts - DAY) || 0;
      const rv = slc.slice(-3).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-9, -3).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const code = evaluateToken({ symbol: sym, exchange: 'BT', price: cl, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: 0, oiDivergenceBearish: Math.max(...slc.slice(-3).map((c) => c.high)) > Math.max(...slc.slice(-6, -3).map((c) => c.high)) && vr < -0.15, spotCvdSlope: cvd, perpCvdSlope: cvd, liqFlushDetected: chg <= -14 && vr > 0.8, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? (bn - b24) / b24 * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;
      if (!((code === 'FLIP_SHORT' && fr < 0) || code === 'CAPITULATION_FLIP' || (code === 'STRONG_SHORT' && fr >= 0.0001))) continue;
      if (ts - (last[code] || 0) < HOUR) continue; last[code] = ts;
      const ePx = +kl[k + 1][1]; if (!(ePx > 0)) continue;
      const isS = code === 'FLIP_SHORT', atr = calcAtr(slc, 14) || ePx * 0.03, dist = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 4)), sl = isS ? ePx + dist : ePx - dist, tp = code === 'CAPITULATION_FLIP' ? ePx * 2 : 0;
      let q = fi + 1, cf = 0, mfe = 0, ex48 = null, ex72 = null; const snaps = [];
      for (let f = 1; f <= 72; f++) {
        const br = kl[k + f], bts = +br[0], o = +br[1], h = +br[2], l = +br[3], c = +br[4];
        while (q < fl.length && fl[q].t <= bts) { if (fl[q].t > ts) cf += fl[q].r; q++; }
        const fav = isS ? (ePx - l) / ePx * 100 : (h - ePx) / ePx * 100; if (fav > mfe) mfe = fav; const fAcc = (isS ? cf : -cf) * 100;
        if (isS ? h >= sl : l <= sl) { const xp = isS ? Math.max(sl, o) : Math.min(sl, o), pxR = (isS ? (ePx - xp) : (xp - ePx)) / ePx * 100; if (!ex48) ex48 = { pxR, fAcc, bts, re: 'S' }; ex72 = { pxR, fAcc, bts, re: 'S' }; break; }
        if (tp > 0 && h >= tp) { if (!ex48) ex48 = { pxR: 100, fAcc, bts, re: 'T' }; ex72 = { pxR: 100, fAcc, bts, re: 'T' }; break; }
        const curR = (isS ? (ePx - c) / ePx : (c - ePx) / ePx) * 100, slL = (isS ? (sl - c) : (c - sl)) / ePx * 100;
        snaps.push([f * 60, curR, mfe, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, slL, fAcc, flAt(bts), brAt(bts), bts]);
        if (f === 48) ex48 = { pxR: curR, fAcc, bts, re: 'E' }; if (f === 72) ex72 = { pxR: curR, fAcc, bts, re: 'E' };
      }
      if (!ex48) continue;
      trs.push({ era, sym, ts, code, e: { atrPct: (atr / cl) * 50, slDistPct: dist / ePx * 100, fl: flAt(ts), br: brAt(ts), chg }, ex48, ex72: ex72 || ex48, snaps });
    }
  }
  return trs;
}
async function load21() { const kDir = path.join(CACHE, 'archive_2021_2024_1h/klines1h'), fDir = path.join(CACHE, 'archive_2021_2025h1_funding'), fSet = new Set((await fs.readdir(fDir)).filter((f) => f.endsWith('.json'))); const syms = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json') && fSet.has(f)).map((f) => f.replace('.json', '')).filter((s) => !isExcludedResMomSymbol(s)).sort(); const ld = []; for (let i = 0; i < syms.length; i += 25) { const ch = await Promise.all(syms.slice(i, i + 25).map(async (sym) => { const [kl, fl] = await Promise.all([readJson(path.join(kDir, `${sym}.json`)), readJson(path.join(fDir, `${sym}.json`))]); return Array.isArray(kl) && kl.length >= 180 && Array.isArray(fl) ? { sym, kl, fl: fl.map((r) => ({ t: +r[0], r: +r[1] })).filter((x) => x.t > 0 && Number.isFinite(x.r)).sort((a, b) => a.t - b.t) } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, new Map((ld.find((x) => x.sym === 'BTCUSDT')?.kl || []).map((r) => [+r[0], +r[4]])), '21-24'); }
async function loadH1() { const ZIPS = [{ dir: path.join(CACHE, 'blind_q1_2025/zips'), months: ['2025-01', '2025-02', '2025-03'] }, { dir: path.join(CACHE, 'blind_q2_2025/zips'), months: ['2025-04', '2025-05', '2025-06'] }]; const sm = new Map(); for (const { dir, months } of ZIPS) { const files = await fs.readdir(dir), fSet = new Set(files); for (const f of files) { const m = /^([A-Z0-9]+USDT)-15m-(\d{4}-\d{2})\.zip$/.exec(f); if (!m || !months.includes(m[2]) || isExcludedResMomSymbol(m[1]) || !fSet.has(`${m[1]}-fund-${m[2]}.zip`)) continue; if (!sm.has(m[1])) sm.set(m[1], []); sm.get(m[1]).push({ dir, mo: m[2] }); } } const syms = [...sm.keys()].filter((s) => sm.get(s).length >= 3).sort(); const agg1h = (csv) => { const mp = new Map(); if (!csv) return []; for (const l of csv.split('\n')) { if (!l || l.startsWith('open_time')) continue; const p = l.split(','), ts = +p[0], o = +p[1], h = +p[2], lo = +p[3], c = +p[4], v = +p[5] || 0, qv = +p[7] || 0; if (!(ts > 0 && c > 0)) continue; const hk = Math.floor(ts / HOUR) * HOUR, ex = mp.get(hk); if (!ex) mp.set(hk, [hk, o, h, lo, c, v, qv]); else { if (h > ex[2]) ex[2] = h; if (lo < ex[3]) ex[3] = lo; ex[4] = c; ex[5] += v; ex[6] += qv; } } return [...mp.values()].sort((a, b) => a[0] - b[0]); }; const parseF = (csv) => { const o = []; if (!csv) return o; for (const l of csv.split('\n')) { if (!l || l.startsWith('calc_time')) continue; const p = l.split(','), t = +p[0], r = +p[2]; if (t > 0 && Number.isFinite(r)) o.push({ t, r }); } return o; }; const btcM = new Map(); for (const bf of (await fs.readdir(path.join(CACHE, 'btc_2025_h1'))).filter((f) => f.endsWith('.zip')).sort()) for (const r of agg1h(await unzipCsv(path.join(CACHE, 'btc_2025_h1', bf)))) btcM.set(r[0], r[4]); const ld = []; for (let i = 0; i < syms.length; i += 12) { const ch = await Promise.all(syms.slice(i, i + 12).map(async (sym) => { const bm = new Map(), fl = []; for (const { dir, mo } of sm.get(sym).sort((a, b) => a.mo.localeCompare(b.mo))) { const [kc, fc] = await Promise.all([unzipCsv(path.join(dir, `${sym}-15m-${mo}.zip`)), unzipCsv(path.join(dir, `${sym}-fund-${mo}.zip`))]); for (const r of agg1h(kc)) bm.set(r[0], r); fl.push(...parseF(fc)); } const kl = [...bm.values()].sort((a, b) => a[0] - b[0]); fl.sort((a, b) => a.t - b.t); return kl.length >= 180 ? { sym, kl, fl } : null; })); for (const c of ch) if (c) ld.push(c); } return extractFromLd(ld, btcM, 'H1_25'); }
const t21 = await load21(), tH1 = await loadH1();
const t18 = raw18.map((t) => ({ era: '18M_1m', sym: t.sym, ts: t.ts, code: t.code, e: { ...t.e, slDistPct: Math.min(50, Math.max(2, t.e.atrPct * 8)) }, ex48: { pxR: t.ex48[0] + 0.12, fAcc: 0, bts: t.ex48[1], re: t.ex48[2] }, ex72: { pxR: (t.ex72 ? t.ex72[0] : t.ex48[0]) + 0.12, fAcc: 0, bts: t.ex72 ? t.ex72[1] : t.ex48[1], re: t.ex72 ? t.ex72[2] : t.ex48[2] }, snaps: t.snaps }));
const allWa = [...t21, ...tH1, ...t18].sort((a, b) => a.ts - b.ts);

// === PART A: TEST ALL 4 `WALLET A` `TP/SL` FIXES BY `CODE` & `ERA` (STRICTLY 1m/1h REAL SNAPS!) ===
function evalTrade(t, { capSoftOff = false, capTp = 0, capTrail = null, ssTp = 0, ssTrail = [50, 20], fsTp = 0, hardGap = 0, softSlip = 0, entrySlipBps = 0 } = {}) {
  const slDist = Math.max(2, t.e.slDistPct), fee = 0.12 + entrySlipBps / 100;
  let re = t.ex48.re, exTs = t.ex48.bts, netR = t.ex48.pxR + t.ex48.fAcc - (re === 'T' ? 0.09 + entrySlipBps / 100 : fee) - (re === 'S' ? hardGap : 0), hit = false, mfe = 0;
  const unr = new Map();
  for (const sn of t.snaps) {
    if (sn[17] >= t.ex48.bts) break;
    unr.set(new Date(sn[17]).toISOString().slice(0, 10), Math.max(-100, sn[1] + sn[14] - fee * 0.5));
    if (sn[0] < 60 || sn[0] % 60 !== 0) continue;
    if (sn[2] > mfe) mfe = sn[2];
    // New TP checks (hourly close conservative — zero wick optimism!)
    if (t.code === 'CAPITULATION_FLIP' && capTp > 0 && sn[1] >= capTp) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
    if (t.code === 'CAPITULATION_FLIP' && capTrail && mfe >= capTrail[0] && sn[1] <= capTrail[1]) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
    if (t.code === 'STRONG_SHORT' && ssTp > 0 && sn[1] >= ssTp) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
    if (t.code === 'STRONG_SHORT' && ssTrail && mfe >= ssTrail[0] && sn[1] <= ssTrail[1]) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
    if (t.code === 'FLIP_SHORT' && fsTp > 0 && sn[1] >= fsTp) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
    // Existing TR50 for non-SS? Keep original simWA TR50 for FS/CAP baseline parity!
    if (t.code !== 'STRONG_SHORT' && !capTrail && mfe >= 50 && sn[1] <= 20) { netR = sn[1] + sn[14] - fee; exTs = sn[17]; hit = true; break; }
    // Soft SL (test turning off on CAP!)
    if (t.code === 'FLIP_SHORT' && sn[13] / slDist < 0.35) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; }
    if (t.code === 'CAPITULATION_FLIP' && !capSoftOff && sn[13] / slDist < 0.35) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; }
    if (t.code === 'STRONG_SHORT' && predV2(t, sn) >= 0.55) { netR = sn[1] + sn[14] - fee - softSlip; exTs = sn[17]; hit = true; break; }
  }
  if (!hit && re === 'E' && netR <= 0 && t.code !== 'STRONG_SHORT') { netR = t.ex72.pxR + t.ex72.fAcc - fee - (t.ex72.re === 'S' ? hardGap : 0); exTs = t.ex72.bts; }
  return { ...t, exTs, netR: Math.max(-100, netR), slDist, unr };
}

console.log('=== PHASE 143A: `WALLET A` `TP/SL` LEAK FIXES (`AVG % / TRADE` ACROSS `3/3` ERAS!) ===');
const byEra = (code, opts, lbl) => {
  const row = ['21-24', 'H1_25', '18M_1m'].map((er) => {
    const s = allWa.filter((t) => t.code === code && t.era === er).map((t) => evalTrade(t, opts).netR);
    return `${er}:${mean(s).toFixed(2).padStart(6)}%`;
  }).join(' | ');
  const all = allWa.filter((t) => t.code === code).map((t) => evalTrade(t, opts).netR);
  console.log(`  ${lbl.padEnd(32)} | ALL:${mean(all).toFixed(2).padStart(6)}% (n=${all.length}) | ${row}`);
};
console.log('  --- CAPITULATION_FLIP ---');
byEra('CAPITULATION_FLIP', {}, 'BASE (softSL ON, TP100, TR50)');
byEra('CAPITULATION_FLIP', { capSoftOff: true }, 'FIX: capSoftOff (no soft SL)');
byEra('CAPITULATION_FLIP', { capSoftOff: true, capTp: 30 }, 'capSoftOff + CAP TP +30%');
byEra('CAPITULATION_FLIP', { capSoftOff: true, capTp: 40 }, 'capSoftOff + CAP TP +40%');
byEra('CAPITULATION_FLIP', { capSoftOff: true, capTrail: [25, 10] }, 'capSoftOff + CAP TR25->10');
byEra('CAPITULATION_FLIP', { capSoftOff: true, capTrail: [30, 15] }, 'capSoftOff + CAP TR30->15');
console.log('  --- STRONG_SHORT ---');
byEra('STRONG_SHORT', {}, 'BASE (TR50->20, NO TP)');
byEra('STRONG_SHORT', { ssTp: 20, ssTrail: null }, 'SS TP +20% (hourly close)');
byEra('STRONG_SHORT', { ssTp: 25, ssTrail: null }, 'SS TP +25% (hourly close)');
byEra('STRONG_SHORT', { ssTp: 30, ssTrail: null }, 'SS TP +30% (hourly close)');
byEra('STRONG_SHORT', { ssTp: 40, ssTrail: null }, 'SS TP +40% (hourly close)');
byEra('STRONG_SHORT', { ssTrail: [25, 10] }, 'SS TR25->10');
byEra('STRONG_SHORT', { ssTrail: [30, 12] }, 'SS TR30->12');
console.log('  --- FLIP_SHORT ---');
byEra('FLIP_SHORT', {}, 'BASE (softSL ON, NO TP)');
byEra('FLIP_SHORT', { fsTp: 20 }, 'FS TP +20% (hourly close)');
byEra('FLIP_SHORT', { fsTp: 25 }, 'FS TP +25% (hourly close)');
byEra('FLIP_SHORT', { fsTp: 30 }, 'FS TP +30% (hourly close)');

// === PART B: UNIFIED `WALLET A` + `686`-COIN `5.9Y` `M10` (`maxExp === 1.0000×, leakD === 0`, `0% V5`!) ===
function simWA(coreRs, ds, waOpts = {}, { maxOpen = 20, pctEq = 0.05, buf = 0.20, uMax = 0.40, noCapBigMult = false } = {}) {
  const res = allWa.map((t) => evalTrade(t, waOpts));
  let eq = 10000, prevWc = 1 - buf, prevEq = 10000, ti = 0, leakD = 0, maxExp = 0; const open = [], act = new Set(), cd = new Map(), ch = [], drs = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exTs <= ts) { eq += open[i].m * open[i].netR / 100; cd.set(open[i].sym, open[i].exTs + 24 * HOUR); act.delete(open[i].sym); open.splice(i, 1); } };
  for (let di = 0; di < ds.length; di++) {
    const dk = ds[di], t00 = Date.parse(dk + 'T00:00:00Z'), t24 = t00 + DAY - 1; fl(t00);
    const nav00 = Math.max(10, eq + open.reduce((s, o) => s + o.lu, 0)), u00 = Math.min(1, open.reduce((s, o) => s + o.m, 0) / nav00);
    const wC = 1 - Math.max(buf, Math.min(uMax, u00)), cN = nav00 * wC; eq -= Math.abs(wC - prevWc) * nav00 * 0.0014; prevWc = wC;
    while (ti < res.length && res[ti].ts <= t24) {
      const t = res[ti++]; if (t.ts < t00) continue; fl(t.ts);
      if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= maxOpen) continue;
      if (t.code === 'CAPITULATION_FLIP' && ch.filter((x) => t.ts - x <= DAY).length >= 2) continue;
      let mult = t.slDist < 15 ? 0.35 : (!noCapBigMult && t.slDist >= 25 ? 1.45 : (noCapBigMult && t.code !== 'CAPITULATION_FLIP' && t.slDist >= 25 ? 1.45 : 1));
      if (t.code === 'CAPITULATION_FLIP') { if (t.e.fl >= 50 && t.e.chg <= -20) mult *= 1.45; else if (t.e.fl < 50) mult *= 0.40; const rc = open.filter((o) => o.code === 'CAPITULATION_FLIP' && t.ts - o.ts <= 12 * HOUR).length; mult *= rc <= 1 ? 1 : (rc <= 3 ? 0.70 : (rc <= 5 ? 0.50 : 0.35)); }
      const rawM = nav00 * pctEq * clamp(mult, 0.25, 1.80), avail = Math.max(0, Math.min(nav00 * uMax, nav00 - cN) - open.reduce((s, o) => s + o.m, 0));
      const m = Math.min(rawM, avail); if (m < Math.max(8, rawM * 0.5)) continue;
      act.add(t.sym); open.push({ ...t, m, lu: 0 }); if (t.code === 'CAPITULATION_FLIP') ch.push(t.ts);
    }
    const exp = (cN + open.reduce((s, o) => s + o.m, 0)) / nav00; if (exp > maxExp) maxExp = exp; if (exp > 1.0001) leakD++;
    fl(t24); eq += cN * (coreRs[di] || 0);
    let unr = 0; for (const o of open) { const u = o.unr.get(dk); if (u !== undefined) o.lu = o.m * u / 100; unr += o.lu; }
    const ne = Math.max(10, eq + unr); drs.push((ne - prevEq) / prevEq); prevEq = ne;
  }
  return { drs, maxExp, leakD };
}

console.log('\n=== PHASE 143B: STANDALONE `WALLET A` + `686`-COIN `5.9Y` `M10` (`0% V5`, `<= 1.0000×`, `UNCAPPED`!) ===');
const waFixed = { capSoftOff: true, capTp: 30, ssTp: 30, ssTrail: null };
const aBase = simWA(m10s.m10_next7, m10s.ds, {});
const aFix = simWA(m10s.m10_next7, m10s.ds, waFixed, { noCapBigMult: true });
const aWick3 = simWA(m10s.m10_wick3, m10s.ds, waFixed, { noCapBigMult: true });
const aSafe = simWA(m10s.m10_safe_next7, m10s.ds, waFixed, { noCapBigMult: true });
const aQuad = simWA(m10s.m10_next_quad, m10s.ds, { ...waFixed, hardGap: 20, softSlip: 5, entrySlipBps: 50 }, { noCapBigMult: true });
const aM5 = simWA(m10s.m5_next7, m10s.ds, waFixed, { noCapBigMult: true });
const a10 = simWA(m10s.m10_next7, m10s.ds, waFixed, { maxOpen: 10, pctEq: 0.10, noCapBigMult: true });
console.log(`  AUDIT: maxExp=${aFix.maxExp.toFixed(4)}x, leakD=${aFix.leakD}`);
pr('PURE M10_NEXT7 (no Wallet A)', m10s.m10_next7, m10s.ds);
pr('A_20S(BASE) + M10_NEXT7 (7bp!)', aBase.drs, m10s.ds);
pr('A_20S(TP/SL FIX) + M10_NEXT7 (7bp!)', aFix.drs, m10s.ds);
pr('A_20S(TP/SL FIX) + M10_WICK3 (3bp!)', aWick3.drs, m10s.ds);
pr('A_20S(TP/SL FIX) + M10_SAFE_NEXT7', aSafe.drs, m10s.ds);
pr('A_20S(TP/SL FIX) + M10_NEXT7 QUAD!!', aQuad.drs, m10s.ds);
pr('A_20S(TP/SL FIX) + M5_NEXT7 (7bp!)', aM5.drs, m10s.ds);
pr('A_10S(TP/SL FIX) + M10_NEXT7 (7bp!)', a10.drs, m10s.ds);
