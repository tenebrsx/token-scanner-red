/**
 * PHASE 72B — FINAL VERIFICATION OF `SAFE_DAY3` (`A_REBORN_SAFE_7Y`) ON:
 *   1. Exact `18M` `52k`-bar MTM (`SR`, `Cal`, `Boot5k`, `GAP+10%`, `50/50 V5` blend!)
 *   2. Exact blind `329`-coin `30d 1m` (`14.26M` real `1m` bars!)
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const { events } = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json', 'utf8'));
const v5Raw = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_v5_18m_daily.json', 'utf8'));
const v5ByDay = new Map(v5Raw.map((x) => [new Date(x.d).toISOString().slice(0, 10), x.r]));
const allDays = [...v5ByDay.keys()].sort();
const N_DAYS = allDays.length;
const T0 = Date.parse(allDays[0] + 'T00:00:00Z'), T1 = Date.parse(allDays.at(-1) + 'T23:45:00Z');
const BAR_MS = 15 * 60_000, HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const v5Ret = allDays.map((d) => v5ByDay.get(d) || 0);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]; };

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

function run18(lbl, { slAtr = 8, slCap = 0.50, skipBr55 = true, maxCapDay = 3, ddBrake = true, capWt = 1.0, gap = 0, fee = 0.12, slip = 0.20 } = {}) {
  let eq = 1000, pk = 1000, brk = false, open = [], act = new Set(), cd = new Map(), trs = [], capDay = new Map();
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { eq += open[i].pnl; if (eq > pk) pk = eq; const d = (pk - eq) / pk * 100; if (ddBrake) { if (d >= 15) brk = true; else if (d <= 7.5) brk = false; } cd.set(open[i].sym, open[i].exitTs + 24 * HOUR_MS); act.delete(open[i].sym); open.splice(i, 1); } };
  for (const ev of events) {
    fl(ev.ts);
    const isFs = ev.code === 'FLIP_SHORT' && ev.fundRate < 0, isCap = ev.code === 'CAPITULATION_FLIP' && ev.oiChg4h < 0;
    if (!isFs && !isCap) continue;
    if (isCap && skipBr55 && ev.breadth >= 55) continue;
    const dk = new Date(ev.ts).toISOString().slice(0, 10);
    if (isCap && maxCapDay > 0 && (capDay.get(dk) || 0) >= maxCapDay) continue;
    if (act.has(ev.sym) || (cd.get(ev.sym) || 0) > ev.ts || open.length >= 10) continue;
    const used = open.reduce((s, o) => s + o.m, 0);
    const m = Math.min(eq - used, eq * 0.10 * (isCap ? capWt : 1.0) * (ddBrake && brk ? 0.5 : 1.0));
    if (m < 10) continue;
    const o = sim18(ev, slAtr, slCap, gap, fee, slip);
    if (isCap) capDay.set(dk, (capDay.get(dk) || 0) + 1);
    const tr = { sym: ev.sym, half: ev.half, ts: ev.ts, exitTs: o.exitTs, m, pnl: Math.max(-m, m * (o.r / 100)), path: o.path };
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
  const byH = ['H2_25', 'H1_26', 'H2_26'].map((h) => trs.filter((t) => t.half === h).reduce((s, t) => s + t.pnl, 0));
  console.log(`  ${lbl.padEnd(32)} | $${eq.toFixed(0).padStart(5)} | MTM-W ${ddW.toFixed(1).padStart(4)}% | SR ${sr.toFixed(2)} | Cal ${cal.toFixed(2).padStart(5)} | tr=${trs.length} ex5C $${ex5.toFixed(0).padStart(4)} | [${byH.map(v=>v.toFixed(0)).join('/')}]`);
  return { dRet, eq };
}

console.log('=== 1. `18M` EXACT `52K`-BAR MTM: `SAFE_DAY3` (`A_REBORN_SAFE_7Y`) & `SAFE_CAP5` ===');
const s3 = run18('SAFE_DAY3 (SL8,br<55,max3C,Brk)', {});
const s3g = run18('SAFE_DAY3 GAP+10% (thin-alt)', { gap: 10, fee: 0.5, slip: 0.5 });
const sC5 = run18('SAFE_CAP5 (SL8,br<55,CAP.5,Brk)', { maxCapDay: 0, capWt: 0.5 });
const sC5g = run18('SAFE_CAP5 GAP+10% (thin-alt)', { maxCapDay: 0, capWt: 0.5, gap: 10, fee: 0.5, slip: 0.5 });
let eB = 10000, pkB = 10000, ddB = 0; const rB = allDays.map((_, i) => { const r = 0.5 * v5Ret[i] + 0.5 * s3.dRet[i]; eB *= (1 + r); pkB = Math.max(pkB, eB); ddB = Math.max(ddB, (pkB - eB) / pkB * 100); return r; });
console.log(`  50/50 V5 + SAFE_DAY3 (<=1.0x)    | $${eB.toFixed(0)} | DD ${ddB.toFixed(1)}% | SR ${((mean(rB)/std(rB))*Math.sqrt(365)).toFixed(2)}`);

// 2. Blind 329-coin 30d 1m check!
const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const K1M_DIR = path.join(CACHE, 'token_scanner_30d_1m_coins'), ENR_DIR = path.join(CACHE, 'token_scanner_30d_enriched'), BTC_DIR = path.join(CACHE, 'hires_s3', 'BTCUSDT');
const BAR15_MS = 15 * 60_000;
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function lastAtOrBefore(arr, ts, getTs) { let lo = 0, hi = arr.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 0 ? arr[ans] : null; }
function cvdSlope(bars, n = 10) { const sub = bars.slice(-n); if (sub.length < 3) return 0; let b = 0, t = 0; for (const x of sub) { t += x.volume || 0; b += 2 * (x.takerBuy || 0) - (x.volume || 0); } return t > 0 ? Math.max(-100, Math.min(100, (b / t) * 100)) : 0; }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
const btcC = new Map(); for (const f of (await fs.readdir(BTC_DIR)).filter((x) => x.endsWith('.json')).sort()) { const r = await readJson(path.join(BTC_DIR, f)); for (const x of r?.klines1m || []) btcC.set(Number(x[0]), Number(x[4])); }
const gCnt = new Map(), tCnt = new Map(), sigs = [];
const files = (await fs.readdir(K1M_DIR)).filter((f) => f.endsWith('.json')).sort();
for (let i = 0; i < files.length; i += 12) {
  await Promise.all(files.slice(i, i + 12).map(async (f) => {
    const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) return;
    const [kRaw, enr] = await Promise.all([readJson(path.join(K1M_DIR, f)), readJson(path.join(ENR_DIR, f))]);
    const p1m = kRaw?.perp1m; if (!Array.isArray(p1m) || p1m.length < 2000) return;
    const fundArr = Array.isArray(enr?.fundingArr) ? [...enr.fundingArr].sort((a, b) => a.time - b.time) : [];
    const oiArr = enr?.oi1h ? Object.entries(enr.oi1h).map(([t, v]) => [Number(t), Number(v)]).sort((a, b) => a[0] - b[0]) : [];
    const spotByTs = new Map((Array.isArray(enr?.spotCompact) ? enr.spotCompact : []).map((r) => [Number(r[0]), r]));
    const c15 = []; let cur = null;
    for (let j = 0; j < p1m.length; j++) { const [ts, o, h, l, c, v, tb] = p1m[j], b = Math.floor(Number(ts) / BAR15_MS) * BAR15_MS; const on = +o, hn = +h, ln = +l, cn = +c, vn = +(v || 0), tbn = +(tb || 0); if (!cur || cur.ts !== b) { if (cur) c15.push(cur); cur = { ts: b, idxEnd: j, open: on, high: hn, low: ln, close: cn, volume: vn, takerBuy: tbn, qv: vn * cn }; } else { if (hn > cur.high) cur.high = hn; if (ln < cur.low) cur.low = ln; cur.close = cn; cur.volume += vn; cur.takerBuy += tbn; cur.qv += vn * cn; cur.idxEnd = j; } }
    if (cur) c15.push(cur); if (c15.length < 150) return;
    for (let k = 96; k < c15.length; k++) { tCnt.set(c15[k].ts, (tCnt.get(c15[k].ts) || 0) + 1); if (c15[k].close > c15[k - 96].close) gCnt.set(c15[k].ts, (gCnt.get(c15[k].ts) || 0) + 1); }
    const qvP = new Float64Array(c15.length + 1); for (let k = 0; k < c15.length; k++) qvP[k + 1] = qvP[k] + c15[k].qv;
    let fi = 0, oi = 0;
    for (let k = 96; k < c15.length - 1; k++) {
      const b = c15[k], r24 = c15[k - 96].close; if (!(b.close > 0 && r24 > 0)) continue;
      const chg = ((b.close - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 96]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      const tsC = Number(p1m[b.idxEnd][0]); while (fi + 1 < fundArr.length && fundArr[fi + 1].time <= tsC) fi++;
      const fr = fundArr.length && fundArr[fi].time <= tsC ? Number(fundArr[fi].rate || 0) : 0;
      while (oi + 1 < oiArr.length && oiArr[oi + 1][0] <= tsC - HOUR_MS) oi++;
      let oic = 0; if (oiArr.length && oiArr[oi][0] <= tsC - HOUR_MS) { const p = lastAtOrBefore(oiArr, tsC - 5 * HOUR_MS, (x) => x[0]); if (p && p[1] > 0) oic = Math.max(-30, Math.min(40, ((oiArr[oi][1] - p[1]) / p[1]) * 100)); }
      const slc = c15.slice(k - 48, k + 1), pCvd = cvdSlope(slc, 10); let sCvd = pCvd, sT = 0, sB = 0;
      for (let m = k - 9; m <= k; m++) { const sr = spotByTs.get(c15[m].ts); if (sr) { const sv = +sr[5] || 0, sb = +sr[7] || 0; sT += sv; sB += 2 * sb - sv; } }
      if (sT > 0) sCvd = Math.max(-100, Math.min(100, (sB / sT) * 100));
      const bn = btcC.get(tsC) || 0, b24 = btcC.get(tsC - DAY_MS) || 0;
      const rv = slc.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const res = evaluateToken({ symbol: sym, exchange: 'BINANCE', price: b.close, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: oic, oiDivergenceBearish: Math.max(...slc.slice(-6).map(c=>c.high)) > Math.max(...slc.slice(-12,-6).map(c=>c.high)) && vr < -0.15, spotCvdSlope: sCvd, perpCvdSlope: pCvd, liqFlushDetected: chg <= -14 && vr > 1.0, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 });
      const code = res.state?.code; if (!((code === 'FLIP_SHORT' && fr < 0) || (code === 'CAPITULATION_FLIP' && oic < 0))) continue;
      const sJ = b.idxEnd + 1; if (sJ + 30 >= p1m.length) continue; const ePx = +p1m[sJ][1]; if (!(ePx > 0)) continue;
      const atr = calcAtr(slc, 14) || ePx * 0.015, isS = code === 'FLIP_SHORT', d = Math.min(ePx * 0.50, Math.max(ePx * 0.02, atr * 8));
      const sl = isS ? ePx + d : ePx - d, tp = !isS ? ePx * 2.0 : 0, eJ = Math.min(p1m.length, sJ + 2880);
      let xp = ePx, cf = 0, ei = eJ - sJ - 1, ff = fi, isTp = false;
      for (let j = sJ; j < eJ; j++) { const [mts, o, h, l, c] = p1m[j]; while (ff + 1 < fundArr.length && fundArr[ff + 1].time <= +mts) { ff++; if (fundArr[ff].time > tsC) cf += +fundArr[ff].rate || 0; } if (isS ? +h >= sl : +l <= sl) { xp = (isS ? Math.max(sl, +o) * 1.002 : Math.min(sl, +o) * 0.998); ei = j - sJ; break; } if (tp > 0 && +h >= tp) { xp = tp; isTp = true; ei = j - sJ; break; } if (j === eJ - 1) xp = +c; }
      sigs.push({ sym, ts: tsC, barTs: b.ts, code, r: (isS ? (ePx - xp) / ePx : (xp - ePx) / ePx) * 100 + (isS ? cf * 100 : -cf * 100) - (isTp ? 0.07 : 0.12), exitTs: +p1m[sJ + ei][0] });
    }
  }));
}
for (const s of sigs) s.br = (tCnt.get(s.barTs) || 0) ? ((gCnt.get(s.barTs) || 0) / tCnt.get(s.barTs)) * 100 : 50;
sigs.sort((a, b) => a.ts - b.ts);
console.log('\n=== 2. BLIND `329`-COIN `30D 1M` (`14.26M` REAL `1M` BARS) ===');
for (const [nm, opts] of [['SAFE_DAY3 (SL8,br<55,max3C,Brk)', { skipBr55: true, maxCapDay: 3, capWt: 1.0 }], ['SAFE_CAP5 (SL8,br<55,CAP.5,Brk)', { skipBr55: true, maxCapDay: 0, capWt: 0.5 }]]) {
  let eq = 1000, pk = 1000, dd = 0, open = [], act = new Set(), cd = new Map(), capDay = new Map(), n = 0;
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { eq += open[i].pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); cd.set(open[i].sym, open[i].exitTs + 24 * HOUR_MS); act.delete(open[i].sym); n++; open.splice(i, 1); } };
  for (const s of sigs) { fl(s.ts); const isC = s.code === 'CAPITULATION_FLIP'; if (isC && opts.skipBr55 && s.br >= 55) continue; const dk = new Date(s.ts).toISOString().slice(0, 10); if (isC && opts.maxCapDay > 0 && (capDay.get(dk) || 0) >= opts.maxCapDay) continue; if (act.has(s.sym) || (cd.get(s.sym) || 0) > s.ts || open.length >= 10) continue; const u = open.reduce((a, o) => a + o.m, 0), m = Math.min(eq - u, eq * 0.10 * (isC ? opts.capWt : 1.0)); if (m < 10) continue; if (isC) capDay.set(dk, (capDay.get(dk) || 0) + 1); act.add(s.sym); open.push({ sym: s.sym, exitTs: s.exitTs, m, pnl: Math.max(-m, m * (s.r / 100)) }); }
  fl(Infinity);
  console.log(`  ${nm.padEnd(32)} | tr=${String(n).padStart(2)} | $1k->$${eq.toFixed(0)} (${eq>=1000?'+':''}${((eq-1000)/10).toFixed(1)}%) | DD ${dd.toFixed(1)}%`);
}
