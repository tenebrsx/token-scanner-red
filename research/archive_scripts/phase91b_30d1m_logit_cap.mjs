/**
 * PHASE 91b — EXACT `30D 1M` (`14.26M` REAL `1m` BARS) CHECK FOR `APEX_V2`, `APEX_V2_22`, `LOGIT_PHYS CAP>=35%`
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, BAR15_MS = 15 * 60_000;
const model = JSON.parse(await fs.readFile('/Users/tenebrisx/Downloads/token-scanner/models/wallet_a_exit_logit.json', 'utf8'));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function cvdSlope(bars, n = 10) { const sub = bars.slice(-n); if (sub.length < 3) return 0; let b = 0, t = 0; for (const x of sub) { t += x.volume || 0; b += 2 * (x.takerBuy || 0) - (x.volume || 0); } return t > 0 ? Math.max(-100, Math.min(100, (b / t) * 100)) : 0; }
function lastAtOrBefore(arr, ts, getTs) { let lo = 0, hi = arr.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 0 ? arr[ans] : null; }
const sig = (z) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
function predCapSlProb(fMap) {
  const m = model.capSlHazardLogit;
  let z = m.b0;
  for (let i = 0; i < m.features.length; i++) {
    const v = Number(fMap[m.features[i]]);
    if (!Number.isFinite(v)) continue;
    z += Math.max(-5, Math.min(5, (v - m.mu[i]) / m.sd[i])) * m.w[i];
  }
  return sig(z);
}

const K1M_DIR = path.join(CACHE, 'token_scanner_30d_1m_coins'), ENR_DIR = path.join(CACHE, 'token_scanner_30d_enriched'), BTC_DIR = path.join(CACHE, 'hires_s3', 'BTCUSDT');
const btcC = new Map();
for (const f of (await fs.readdir(BTC_DIR)).filter((x) => x.endsWith('.json')).sort()) { const r = await readJson(path.join(BTC_DIR, f)); for (const x of r?.klines1m || []) btcC.set(Number(x[0]), Number(x[4])); }
const gCnt = new Map(), fCnt = new Map(), tCnt = new Map(), trs = [];
const files = (await fs.readdir(K1M_DIR)).filter((f) => f.endsWith('.json')).sort();
for (let i = 0; i < files.length; i += 14) {
  await Promise.all(files.slice(i, i + 14).map(async (f) => {
    const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) return;
    const [kRaw, enr] = await Promise.all([readJson(path.join(K1M_DIR, f)), readJson(path.join(ENR_DIR, f))]);
    const p1m = kRaw?.perp1m; if (!Array.isArray(p1m) || p1m.length < 2000) return;
    const fundArr = Array.isArray(enr?.fundingArr) ? [...enr.fundingArr].sort((a, b) => a.time - b.time) : [];
    const oiArr = enr?.oi1h ? Object.entries(enr.oi1h).map(([t, v]) => [Number(t), Number(v)]).sort((a, b) => a[0] - b[0]) : [];
    const spotByTs = new Map((Array.isArray(enr?.spotCompact) ? enr.spotCompact : []).map((r) => [Number(r[0]), r]));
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
      const bars = []; let ff = fi, cf = 0;
      for (let h = 1; h <= 48 && sJ + h * 60 <= eJ; h++) {
        let hi = -Infinity, lo = Infinity, op = +p1m[sJ + (h - 1) * 60][1], cl = +p1m[sJ + h * 60 - 1][4], bts = +p1m[sJ + h * 60 - 1][0];
        for (let j = sJ + (h - 1) * 60; j < sJ + h * 60; j++) { const [mt, , hh, ll] = p1m[j]; if (+hh > hi) hi = +hh; if (+ll < lo) lo = +ll; while (ff + 1 < fundArr.length && fundArr[ff + 1].time <= +mt) { ff++; if (fundArr[ff].time > tsC) cf += +fundArr[ff].rate || 0; } }
        bars.push({ h, o: op, hPx: hi, lPx: lo, c: cl, ts: bts, bar15: Math.floor(bts / BAR15_MS) * BAR15_MS, cf });
      }
      trs.push({ sym, ts: tsC, barTs: b.ts, isS, isCap: !isS, chg, qv, ePx, sl, tp, atrPct: (atr / ePx) * 100, bars });
    }
  }));
}
const brAt = (bt) => { const t = tCnt.get(bt) || 0; return t ? ((gCnt.get(bt) || 0) / t) * 100 : 50; };
const flAt = (bt) => { const t = tCnt.get(bt) || 0; return t ? ((fCnt.get(bt) || 0) / t) * 100 : 0; };
for (const t of trs) { t.br = brAt(t.barTs); t.flushRate = flAt(t.barTs); }
trs.sort((a, b) => a.ts - b.ts);

const CH = new Set(model.checkpointsHours);
function sim(tr, useLogit = false, fundCut = 0) {
  let mfe = 0;
  for (let i = 0; i < tr.bars.length; i++) {
    const b = tr.bars[i];
    const fav = tr.isS ? (tr.ePx - b.lPx) / tr.ePx * 100 : (b.hPx - tr.ePx) / tr.ePx * 100;
    if (fav > mfe) mfe = fav;
    if (tr.isS ? b.hPx >= tr.sl : b.lPx <= tr.sl) {
      const xp = tr.isS ? Math.max(tr.sl, b.o) * 1.002 : Math.min(tr.sl, b.o) * 0.998;
      return { r: (tr.isS ? (tr.ePx - xp) / tr.ePx : (xp - tr.ePx) / tr.ePx) * 100 + (tr.isS ? b.cf : -b.cf) * 100 - 0.12, exitTs: b.ts, reason: 'SL' };
    }
    if (tr.tp > 0 && b.hPx >= tr.tp) return { r: 100 - b.cf * 100 - 0.09, exitTs: b.ts, reason: 'TP100' };
    const curR = (tr.isS ? (tr.ePx - b.c) / tr.ePx : (b.c - tr.ePx) / tr.ePx) * 100;
    const cfR = (tr.isS ? b.cf : -b.cf) * 100;
    if (fundCut > 0 && !tr.isCap && cfR <= -fundCut) return { r: curR + cfR - 0.12, exitTs: b.ts, reason: 'FCUT' };
    if (useLogit && tr.isCap && CH.has(b.h)) {
      const p4 = i >= 4 ? tr.bars[i - 4].c : tr.ePx;
      const prob = predCapSlProb({ curR, mfe, giveback: mfe - curR, mom4h: ((b.c - p4) / p4) * 100, slLeftPct: ((b.c - tr.sl) / tr.ePx) * 100, atrPct: tr.atrPct, flushNow: flAt(b.bar15), brNow: brAt(b.bar15), fracTime: b.h / 48 });
      if (prob >= model.threshold) return { r: curR + cfR - 0.12, exitTs: b.ts, reason: 'ML_SL_EXIT' };
    }
    if (i === tr.bars.length - 1) return { r: curR + cfR - 0.12, exitTs: b.ts, reason: 'TIME' };
  }
  return { r: 0, exitTs: tr.ts, reason: 'EMPTY' };
}

function run(cfg) {
  let eq = 1000, pk = 1000, dd = 0, open = [], act = new Set(), cd = new Map(), sl = 0, ex = 0, tot = 0;
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { const t = open[i]; eq += t.pnl; if (eq > pk) pk = eq; dd = Math.max(dd, (pk - eq) / pk * 100); cd.set(t.sym, t.exitTs + 24 * HOUR_MS); act.delete(t.sym); open.splice(i, 1); } };
  for (const t of trs) {
    fl(t.ts);
    if (t.isCap && t.br >= 55) continue;
    if (t.isCap && cfg.minFl && t.flushRate < cfg.minFl) continue;
    if (t.isCap && cfg.maxCapChg != null && t.chg > cfg.maxCapChg) continue;
    if (act.has(t.sym) || (cd.get(t.sym) || 0) > t.ts || open.length >= 20) continue;
    const m = eq * (t.isCap ? cfg.capPct : 0.05); if (eq - open.reduce((s, o) => s + o.m, 0) < m || m < 10) continue;
    const o = sim(t, cfg.useLogit, cfg.fundCut || 0);
    if (o.reason === 'SL') sl++; if (o.reason === 'ML_SL_EXIT') ex++; tot++;
    act.add(t.sym); open.push({ sym: t.sym, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)) });
  }
  fl(1e15); return { eq, dd, sl, ex, tot };
}

console.log(`30d 1m loaded ${trs.length} signals`);
for (const [nm, cfg] of [
  ['SAFE_20S_C5 BASE (5/2.5)',       { capPct: 0.025, minFl: 0, maxCapChg: null, useLogit: false, fundCut: 0 }],
  ['SAFE_20S_C5 + LOGIT_CAP>=35%',   { capPct: 0.025, minFl: 0, maxCapChg: null, useLogit: true,  fundCut: 5 }],
  ['APEX F50D20 BASE (5/2.5)',       { capPct: 0.025, minFl: 50, maxCapChg: -20, useLogit: false, fundCut: 0 }],
  ['APEX_V2 (5/5, fCut5)',           { capPct: 0.05,  minFl: 50, maxCapChg: -20, useLogit: false, fundCut: 5 }],
  ['APEX_V2 + LOGIT_CAP>=35%',       { capPct: 0.05,  minFl: 50, maxCapChg: -20, useLogit: true,  fundCut: 5 }],
  ['APEX_V2_22 (5/5, <=-22, fCut5)', { capPct: 0.05,  minFl: 50, maxCapChg: -22, useLogit: false, fundCut: 5 }]
]) {
  const o = run(cfg);
  console.log(`  30d ${nm.padEnd(32)}: $${o.eq.toFixed(2)} | DD ${o.dd.toFixed(2)}% | SL ${o.sl} | ML_ex ${o.ex} | n=${o.tot}`);
}
