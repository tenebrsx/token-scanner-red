/**
 * PHASE 84 — PARANOID AUDIT OF `P25` (`F50 + CAP chg24h <= -18/-20/-22/-25%` & `RANK chg24h ASC`)
 *
 * Checks trade counts, `SL%` hit rate, `ex5C`, year-by-year (`2021..2026`), `G0/G10/G20`,
 * AND blind `329`-coin `30d 1m` (`14.26M` real `1m` bars!) — making sure `$1,143` on `21-24 G20`
 * is NOT an `n=10` mirage or `2021`-only fluke!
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
function cvdSlope(bars, n = 10) { const sub = bars.slice(-n); if (sub.length < 3) return 0; let b = 0, t = 0; for (const x of sub) { t += x.volume || 0; b += 2 * (x.takerBuy || 0) - (x.volume || 0); } return t > 0 ? Math.max(-100, Math.min(100, (b / t) * 100)) : 0; }
function lastAtOrBefore(arr, ts, getTs) { let lo = 0, hi = arr.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 0 ? arr[ans] : null; }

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
      const evG = (gap) => {
        let xp = ePx, cf = 0, ei = 48, isTp = false, isSl = false;
        for (let f = 1; f <= 48; f++) { const br = kl[k + f]; if (isS ? +br[2] >= sl : +br[3] <= sl) { xp = (isS ? Math.max(sl, +br[1]) * (1 + (gap > 0 ? 0.5 + gap : 0.2) / 100) : Math.min(sl, +br[1]) * (1 - (gap > 0 ? 0.5 + gap : 0.2) / 100)); ei = f; isSl = true; break; } if (tp > 0 && +br[2] >= tp) { xp = tp; isTp = true; ei = f; break; } if (f === 48) xp = +br[4]; }
        const exTs = +kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
        return { r: (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf * 100 : -cf * 100) - (isTp ? (gap > 0 ? 0.45 : 0.09) : (gap > 0 ? 0.50 : 0.12)), exitTs: exTs, isSl };
      };
      const tot = tCnt.get(ts) || 0;
      evs.push({ sym, ts, yr: new Date(ts).getUTCFullYear(), code, chg, qv, br: tot ? ((gCnt.get(ts) || 0) / tot) * 100 : 50, flushRate: tot ? ((fCnt.get(ts) || 0) / tot) * 100 : 0, g0: evG(0), g20: evG(20) });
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
      const evG = (gap) => {
        let xp = ePx, cf = 0, ei = 192, isTp = false, isSl = false;
        for (let f = 1; f <= 192; f++) { const br = kl[k + f]; if (isS ? br[2] >= sl : br[3] <= sl) { xp = (isS ? Math.max(sl, br[1]) * (1 + (gap > 0 ? 0.5 + gap : 0.2) / 100) : Math.min(sl, br[1]) * (1 - (gap > 0 ? 0.5 + gap : 0.2) / 100)); ei = f; isSl = true; break; } if (tp > 0 && br[2] >= tp) { xp = tp; isTp = true; ei = f; break; } if (f === 192) xp = br[4]; }
        const exTs = kl[k + ei][0]; for (let q = fi + 1; q < fl.length && fl[q].t <= exTs; q++) if (fl[q].t > ts) cf += fl[q].r;
        return { r: (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf * 100 : -cf * 100) - (isTp ? (gap > 0 ? 0.45 : 0.09) : (gap > 0 ? 0.50 : 0.12)), exitTs: exTs, isSl };
      };
      const tot = tCnt.get(ts) || 0;
      evs.push({ sym, ts, yr: ts < Date.UTC(2025, 3, 1) ? 'Q1' : 'Q2', code, chg, qv, br: tot ? ((gCnt.get(ts) || 0) / tot) * 100 : 50, flushRate: tot ? ((fCnt.get(ts) || 0) / tot) * 100 : 0, g0: evG(0), g20: evG(20) });
    }
  }
  return evs;
}

async function load30d1m() {
  const K1M_DIR = path.join(CACHE, 'token_scanner_30d_1m_coins'), ENR_DIR = path.join(CACHE, 'token_scanner_30d_enriched'), BTC_DIR = path.join(CACHE, 'hires_s3', 'BTCUSDT');
  const BAR15_MS = 15 * 60_000;
  const btcC = new Map(); for (const f of (await fs.readdir(BTC_DIR)).filter((x) => x.endsWith('.json')).sort()) { const r = await readJson(path.join(BTC_DIR, f)); for (const x of r?.klines1m || []) btcC.set(+x[0], +x[4]); }
  const gCnt = new Map(), fCnt = new Map(), tCnt = new Map(), sigs = [];
  const files = (await fs.readdir(K1M_DIR)).filter((f) => f.endsWith('.json')).sort();
  for (let i = 0; i < files.length; i += 12) {
    await Promise.all(files.slice(i, i + 12).map(async (f) => {
      const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) return;
      const [kRaw, enr] = await Promise.all([readJson(path.join(K1M_DIR, f)), readJson(path.join(ENR_DIR, f))]);
      const p1m = kRaw?.perp1m; if (!Array.isArray(p1m) || p1m.length < 2000) return;
      const fundArr = Array.isArray(enr?.fundingArr) ? [...enr.fundingArr].sort((a, b) => a.time - b.time) : [];
      const oiArr = enr?.oi1h ? Object.entries(enr.oi1h).map(([t, v]) => [+t, +v]).sort((a, b) => a[0] - b[0]) : [];
      const spotByTs = new Map((Array.isArray(enr?.spotCompact) ? enr.spotCompact : []).map((r) => [+r[0], r]));
      const c15 = []; let cur = null;
      for (let j = 0; j < p1m.length; j++) { const [ts, o, h, l, c, v, tb] = p1m[j], b = Math.floor(+ts / BAR15_MS) * BAR15_MS; const on = +o, hn = +h, ln = +l, cn = +c, vn = +(v || 0), tbn = +(tb || 0); if (!cur || cur.ts !== b) { if (cur) c15.push(cur); cur = { ts: b, idxEnd: j, open: on, high: hn, low: ln, close: cn, volume: vn, takerBuy: tbn, qv: vn * cn }; } else { if (hn > cur.high) cur.high = hn; if (ln < cur.low) cur.low = ln; cur.close = cn; cur.volume += vn; cur.takerBuy += tbn; cur.qv += vn * cn; cur.idxEnd = j; } }
      if (cur) c15.push(cur); if (c15.length < 150) return;
      for (let k = 96; k < c15.length; k++) { const ts = c15[k].ts, chg = (c15[k].close - c15[k - 96].close) / Math.max(1e-12, c15[k - 96].close) * 100; tCnt.set(ts, (tCnt.get(ts) || 0) + 1); if (chg > 0) gCnt.set(ts, (gCnt.get(ts) || 0) + 1); if (chg <= -8) fCnt.set(ts, (fCnt.get(ts) || 0) + 1); }
      const qvP = new Float64Array(c15.length + 1); for (let k = 0; k < c15.length; k++) qvP[k + 1] = qvP[k] + c15[k].qv;
      let fi = 0, oi = 0;
      for (let k = 96; k < c15.length - 1; k++) {
        const b = c15[k], r24 = c15[k - 96].close; if (!(b.close > 0 && r24 > 0)) continue;
        const chg = ((b.close - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 96]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
        const tsC = +p1m[b.idxEnd][0]; while (fi + 1 < fundArr.length && fundArr[fi + 1].time <= tsC) fi++;
        const fr = fundArr.length && fundArr[fi].time <= tsC ? +fundArr[fi].rate || 0 : 0;
        while (oi + 1 < oiArr.length && oiArr[oi + 1][0] <= tsC - HOUR_MS) oi++;
        let oic = 0; if (oiArr.length && oiArr[oi][0] <= tsC - HOUR_MS) { const p = lastAtOrBefore(oiArr, tsC - 5 * HOUR_MS, (x) => x[0]); if (p && p[1] > 0) oic = Math.max(-30, Math.min(40, ((oiArr[oi][1] - p[1]) / p[1]) * 100)); }
        const slc = c15.slice(k - 48, k + 1), pCvd = cvdSlope(slc, 10); let sCvd = pCvd, sT = 0, sB = 0;
        for (let m = k - 9; m <= k; m++) { const sr = spotByTs.get(c15[m].ts); if (sr) { const sv = +sr[5] || 0, sb = +sr[7] || 0; sT += sv; sB += 2 * sb - sv; } }
        if (sT > 0) sCvd = Math.max(-100, Math.min(100, (sB / sT) * 100));
        const bn = btcC.get(tsC) || 0, b24 = btcC.get(tsC - DAY_MS) || 0;
        const rv = slc.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
        const res = evaluateToken({ symbol: sym, exchange: 'BT', price: b.close, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: oic, oiDivergenceBearish: Math.max(...slc.slice(-6).map(c=>c.high)) > Math.max(...slc.slice(-12,-6).map(c=>c.high)) && vr < -0.15, spotCvdSlope: sCvd, perpCvdSlope: pCvd, liqFlushDetected: chg <= -14 && vr > 1.0, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 });
        const code = res.state?.code; if (!((code === 'FLIP_SHORT' && fr < 0) || (code === 'CAPITULATION_FLIP' && oic < 0))) continue;
        const sJ = b.idxEnd + 1; if (sJ + 30 >= p1m.length) continue; const ePx = +p1m[sJ][1]; if (!(ePx > 0)) continue;
        const atr = calcAtr(slc, 14) || ePx * 0.015, isS = code === 'FLIP_SHORT', d = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 8));
        const sl = isS ? ePx + d : ePx - d, tp = !isS ? ePx * 2 : 0, eJ = Math.min(p1m.length, sJ + 2880);
        let xp = ePx, cf = 0, ei = eJ - sJ - 1, ff = fi, isTp = false, isSl = false;
        for (let j = sJ; j < eJ; j++) { const [mts, o, h, l, c] = p1m[j]; while (ff + 1 < fundArr.length && fundArr[ff + 1].time <= +mts) { ff++; if (fundArr[ff].time > tsC) cf += +fundArr[ff].rate || 0; } if (isS ? +h >= sl : +l <= sl) { xp = (isS ? Math.max(sl, +o) * 1.002 : Math.min(sl, +o) * 0.998); ei = j - sJ; isSl = true; break; } if (tp > 0 && +h >= tp) { xp = tp; isTp = true; ei = j - sJ; break; } if (j === eJ - 1) xp = +c; }
        sigs.push({ sym, ts: tsC, barTs: b.ts, yr: '30d', code, chg, qv, g0: { r: (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf * 100 : -cf * 100) - (isTp ? 0.09 : 0.12), exitTs: +p1m[sJ + ei][0], isSl }, g20: { r: 0, exitTs: +p1m[sJ + ei][0], isSl } });
      }
    }));
  }
  for (const s of sigs) { const t = tCnt.get(s.barTs) || 0; s.br = t ? ((gCnt.get(s.barTs) || 0) / t) * 100 : 50; s.flushRate = t ? ((fCnt.get(s.barTs) || 0) / t) * 100 : 0; }
  return sigs;
}

const [ev21, evH1, evNew, ev30] = await Promise.all([
  load1h(path.join(CACHE, 'archive_2021_2024_1h', 'klines1h'), path.join(CACHE, 'archive_2021_2025h1_funding')),
  loadH1_25(),
  load1h(path.join(CACHE, 'unseen_2025_2026_listings', 'klines1h'), path.join(CACHE, 'unseen_2025_2026_listings', 'funding')),
  load30d1m()
]);

function run(evs, { minDrop = 0, minFlush = 50, rank = 'qv', maxOpen = 20, pctEq = 0.05 } = {}, gk = 'g0') {
  const byTs = new Map(); for (const e of evs) { if (!byTs.has(e.ts)) byTs.set(e.ts, []); byTs.get(e.ts).push(e); }
  const tsList = [...byTs.keys()].sort((a, b) => a - b);
  let eq = 1000, pk = 1000, dd = 0, brk = false, open = [], act = new Set(), cd = new Map(), closed = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; dd = Math.max(dd, d); if (d >= 15) brk = true; else if (d <= 7.5) brk = false; cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); closed.push(t); open.splice(i, 1); } };
  for (const ts of tsList) {
    fl(ts);
    const batch = byTs.get(ts).sort((a, b) => rank === 'chg' ? a.chg - b.chg : b.qv - a.qv);
    for (const e of batch) {
      const isC = e.code === 'CAPITULATION_FLIP';
      if (isC && e.br >= 55) continue;
      if (isC && minFlush > 0 && e.flushRate < minFlush) continue;
      if (isC && minDrop > 0 && e.chg > -minDrop) continue;
      if (act.has(e.sym) || (cd.get(e.sym) || 0) > ts || open.length >= maxOpen) continue;
      const rawM = eq * pctEq * (isC ? 0.5 : 1.0) * (brk ? 0.5 : 1.0);
      const u = open.reduce((s, o) => s + o.m, 0); if (eq - u < rawM || rawM < 10) continue;
      const o = e[gk]; act.add(e.sym); open.push({ sym: e.sym, yr: e.yr, isSl: o.isSl, isC, exitTs: o.exitTs, m: rawM, pnl: Math.max(-rawM, rawM * (o.r / 100)) });
    }
  }
  fl(1e15);
  const byC = new Map(); for (const t of closed) byC.set(t.sym, (byC.get(t.sym) || 0) + t.pnl);
  const ex5 = eq - 1000 - [...byC.values()].sort((a, b) => b - a).slice(0, 5).reduce((s, x) => s + x, 0);
  const capT = closed.filter(t=>t.isC), slPct = capT.length ? (capT.filter(t=>t.isSl).length / capT.length) * 100 : 0;
  const yrs = [...new Set(closed.map(t=>t.yr))].sort().map(y=>`${y}:${closed.filter(t=>t.yr===y).reduce((s,t)=>s+t.pnl,0).toFixed(0)}`).join('|');
  return { eq, dd, n: closed.length, nCap: capT.length, slPct, ex5, yrs };
}

for (const [nm, c] of [
  ['F50 BASE (qv DESC)',      { minDrop: 0 }],
  ['F50 RANK chg24h ASC',     { minDrop: 0, rank: 'chg' }],
  ['F50 CAP <= -18%',         { minDrop: 18 }],
  ['F50 CAP <= -20%',         { minDrop: 20 }],
  ['F50 CAP <= -22%',         { minDrop: 22 }],
  ['F50 CAP <= -25%',         { minDrop: 25 }],
  ['10s F50 CAP <= -20%',     { minDrop: 20, maxOpen: 10, pctEq: 0.10 }]
]) {
  console.log(`\n=== ${nm} ===`);
  for (const [dl, evs, doG20] of [['21-24', ev21, true], ['H1_25', evH1, true], ['New223', evNew, true], ['30d1m', ev30, false]]) {
    const r0 = run(evs, c, 'g0'), r20 = doG20 ? run(evs, c, 'g20') : null;
    console.log(`  ${dl.padEnd(7)} | G0:$${r0.eq.toFixed(0).padStart(4)} DD${r0.dd.toFixed(1).padStart(4)}% ex5:$${r0.ex5.toFixed(0).padStart(4)} | tr=${String(r0.n).padStart(3)}(CAP ${String(r0.nCap).padStart(3)}, SL ${r0.slPct.toFixed(0).padStart(2)}%)${r20 ? ` | G20:$${r20.eq.toFixed(0).padStart(4)}` : ''} | ${r0.yrs}`);
  }
}
