/**
 * PHASE 65D — PATH A: TEST UNTOUCHED `stateMachine.js` STATES (`NEAR_EXHAUSTION`, `SQUEEZE_TRAP`, `HOLD_TRAIL`)
 * AT `48H SL=6x cap35%` ON `329`-COIN `30D 1M` (`14.26M` BARS) + `18M` `TP+80..200%` CURVE CHECK!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const K1M_DIR = path.join(CACHE, 'token_scanner_30d_1m_coins');
const ENR_DIR = path.join(CACHE, 'token_scanner_30d_enriched');
const BTC_DIR = path.join(CACHE, 'hires_s3', 'BTCUSDT');
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, BAR15_MS = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function lastAtOrBefore(arr, ts, getTs) { let lo = 0, hi = arr.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 0 ? arr[ans] : null; }
function cvdSlope(bars, n = 10) { const sub = bars.slice(-n); if (sub.length < 3) return 0; let b = 0, t = 0; for (const x of sub) { t += x.volume || 0; b += 2 * (x.takerBuy || 0) - (x.volume || 0); } return t > 0 ? Math.max(-100, Math.min(100, (b / t) * 100)) : 0; }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

// 1. First quick 18M TP-curve check on `A_REBORN_PRO` `10%×10s` (`SL6/35` & `SL8/50`)!
const { events } = JSON.parse(await fs.readFile('/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase54_events_18m.json', 'utf8'));
console.log('=== 1. `18M` LONG-CAP TP CURVE CHECK (`10%×10s`, `Cd24h`, `1.0x`) ===');
for (const [slA, slC] of [[6, 0.35], [8, 0.50]]) {
  for (const tp of [0, 0.8, 1.0, 1.25, 1.5, 2.0]) {
    let eq = 1000, pk = 1000, dd = 0, open = [], act = new Set(), cd = new Map(), tps = 0, trs = 0;
    const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { eq += open[i].pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); cd.set(open[i].sym, open[i].exitTs + 24 * HOUR_MS); act.delete(open[i].sym); open.splice(i, 1); } };
    for (const ev of events) {
      fl(ev.ts);
      if (!((ev.code === 'FLIP_SHORT' && ev.fundRate < 0) || (ev.code === 'CAPITULATION_FLIP' && ev.oiChg4h < 0))) continue;
      if (act.has(ev.sym) || (cd.get(ev.sym) || 0) > ev.ts || open.length >= 10) continue;
      const m = eq * 0.10, used = open.reduce((s, o) => s + o.m, 0); if (m < 10 || eq - used < m) continue;
      const e = ev.nextOpen, isS = ev.dir === 'SHORT', d = Math.min(e * slC, Math.max(e * 0.02, (ev.atr || e * 0.015) * slA));
      const sl = isS ? e + d : e - d, tpPx = (!isS && tp > 0) ? e * (1 + tp) : 0;
      let xp = e, cf = 0, ei = 0, isTp = false; const lim = Math.min(192, ev.fwd.length);
      for (let f = 0; f < lim; f++) { const [o, h, l, c, bf] = ev.fwd[f]; cf += bf; if (isS ? h >= sl : l <= sl) { xp = (isS ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998); ei = f; break; } if (tpPx > 0 && h >= tpPx) { xp = tpPx; isTp = true; ei = f; break; } if (f === lim - 1) { xp = c; ei = f; } }
      if (isTp) tps++;
      const r = (isS ? (e - xp) / e : (xp - e) / e) * 100 + (isS ? cf * 100 : -cf * 100) - (isTp ? 0.09 : 0.12);
      act.add(ev.sym); open.push({ sym: ev.sym, exitTs: ev.ts + (ei + 1) * BAR15_MS, m, pnl: Math.max(-m, m * (r / 100)) }); trs++;
    }
    fl(1e15);
    console.log(`  SL${slA}/${(slC*100).toFixed(0)} TP=${tp === 0 ? 'OFF ' : '+'+(tp*100).toFixed(0)+'%'} | $${eq.toFixed(0).padStart(5)} | rDD ${dd.toFixed(1)}% | tr=${trs} tps=${tps}`);
  }
}

// 2. Check untouched `stateMachine.js` states (`NEAR_EXHAUSTION`, `SQUEEZE_TRAP`) on `329`-coin `30d 1m`!
const btcCloseByMin = new Map();
for (const f of (await fs.readdir(BTC_DIR)).filter((x) => x.endsWith('.json')).sort()) {
  const raw = await readJson(path.join(BTC_DIR, f));
  for (const r of raw?.klines1m || []) btcCloseByMin.set(Number(r[0]), Number(r[4]));
}
const files = (await fs.readdir(K1M_DIR)).filter((f) => f.endsWith('.json')).sort();
const byState = {};
const add = (st, r) => { (byState[st] ||= []).push(r); };
for (let i = 0; i < files.length; i += 12) {
  await Promise.all(files.slice(i, i + 12).map(async (f) => {
    const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) return;
    const [kRaw, enr] = await Promise.all([readJson(path.join(K1M_DIR, f)), readJson(path.join(ENR_DIR, f))]);
    const p1m = kRaw?.perp1m; if (!Array.isArray(p1m) || p1m.length < 2000) return;
    const fundArr = Array.isArray(enr?.fundingArr) ? [...enr.fundingArr].sort((a, b) => a.time - b.time) : [];
    const oiArr = enr?.oi1h ? Object.entries(enr.oi1h).map(([t, v]) => [Number(t), Number(v)]).sort((a, b) => a[0] - b[0]) : [];
    const spotByTs = new Map((Array.isArray(enr?.spotCompact) ? enr.spotCompact : []).map((r) => [Number(r[0]), r]));
    const c15 = []; let cur = null;
    for (let j = 0; j < p1m.length; j++) {
      const [ts, o, h, l, c, v, tb] = p1m[j]; const bucket = Math.floor(Number(ts) / BAR15_MS) * BAR15_MS;
      const on = Number(o), hn = Number(h), ln = Number(l), cn = Number(c), vn = Number(v || 0), tbn = Number(tb || 0);
      if (!cur || cur.ts !== bucket) { if (cur) c15.push(cur); cur = { ts: bucket, idxEnd: j, open: on, high: hn, low: ln, close: cn, volume: vn, takerBuy: tbn, qv: vn * cn }; }
      else { if (hn > cur.high) cur.high = hn; if (ln < cur.low) cur.low = ln; cur.close = cn; cur.volume += vn; cur.takerBuy += tbn; cur.qv += vn * cn; cur.idxEnd = j; }
    }
    if (cur) c15.push(cur); if (c15.length < 150) return;
    const qvPref = new Float64Array(c15.length + 1); for (let k = 0; k < c15.length; k++) qvPref[k + 1] = qvPref[k] + c15[k].qv;
    let fIdx = 0, oIdx = 0, lastStTs = {};
    for (let k = 96; k < c15.length - 1; k += 4) { // hourly step to avoid duplicates
      const b = c15[k], ref24 = c15[k - 96].close; if (!(b.close > 0 && ref24 > 0)) continue;
      const chg24h = ((b.close - ref24) / ref24) * 100, qv24 = qvPref[k + 1] - qvPref[k + 1 - 96];
      if (Math.abs(chg24h) < 8 || qv24 < 5_000_000) continue;
      const tsClose = Number(p1m[b.idxEnd][0]);
      while (fIdx + 1 < fundArr.length && fundArr[fIdx + 1].time <= tsClose) fIdx++;
      const fundRate = fundArr.length && fundArr[fIdx].time <= tsClose ? Number(fundArr[fIdx].rate || 0) : 0;
      while (oIdx + 1 < oiArr.length && oiArr[oIdx + 1][0] <= tsClose - HOUR_MS) oIdx++;
      let oiChg = 0;
      if (oiArr.length && oiArr[oIdx][0] <= tsClose - HOUR_MS) { const oiPrev = lastAtOrBefore(oiArr, tsClose - 5 * HOUR_MS, (x) => x[0]); if (oiPrev && oiPrev[1] > 0) oiChg = Math.max(-30, Math.min(40, ((oiArr[oIdx][1] - oiPrev[1]) / oiPrev[1]) * 100)); }
      const slice = c15.slice(k - 48, k + 1), perpCvd = cvdSlope(slice, 10);
      let spotCvd = perpCvd, spTot = 0, spBuy = 0; for (let m = k - 9; m <= k; m++) { const sr = spotByTs.get(c15[m].ts); if (sr) { const sv = Number(sr[5] || 0), stb = Number(sr[7] || 0); spTot += sv; spBuy += 2 * stb - sv; } }
      if (spTot > 0) spotCvd = Math.max(-100, Math.min(100, (spBuy / spTot) * 100));
      const btcNow = btcCloseByMin.get(tsClose) || 0, btc24 = btcCloseByMin.get(tsClose - DAY_MS) || 0;
      const btcChg24 = btcNow > 0 && btc24 > 0 ? ((btcNow - btc24) / btc24) * 100 : 0;
      const rv = slice.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slice.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
      const l6 = Math.max(...slice.slice(-6).map((c) => c.high)), p6 = Math.max(...slice.slice(-12, -6).map((c) => c.high));
      const res = evaluateToken({ symbol: sym, exchange: 'BINANCE', price: b.close, change24hPct: chg24h, quoteVolume24h: qv24, candles: slice, fundingRate: fundRate, oiChangePct: oiChg, oiDivergenceBearish: l6 > p6 && vr < -0.15, spotCvdSlope: spotCvd, perpCvdSlope: perpCvd, liqFlushDetected: chg24h <= -14 && vr > 1.0, hasOnChainData: false, btcRelativeStrengthPct: chg24h - btcChg24, pumpAgeLegs: chg24h > 55 ? 3 : chg24h > 25 ? 2 : 1 });
      const code = res.state?.code;
      if (!code || code === 'NEUTRAL' || code === 'NO_SETUP') continue;
      if (tsClose - (lastStTs[code] || 0) < 24 * HOUR_MS) continue;
      lastStTs[code] = tsClose;
      const startJ = b.idxEnd + 1; if (startJ + 2880 >= p1m.length) continue;
      const entry = Number(p1m[startJ][1]); if (!(entry > 0)) continue;
      const atr = calcAtr(slice, 14) || entry * 0.015;
      const evalDir = (isS) => {
        const d = Math.min(entry * 0.35, Math.max(entry * 0.02, atr * 6));
        const sl = isS ? entry + d : entry - d;
        let xp = entry, cf = 0, ff = fIdx;
        for (let j = startJ; j < startJ + 2880; j++) {
          const [mts, o, h, l, c] = p1m[j];
          while (ff + 1 < fundArr.length && fundArr[ff + 1].time <= Number(mts)) { ff++; if (fundArr[ff].time > tsClose) cf += Number(fundArr[ff].rate || 0); }
          if (isS ? Number(h) >= sl : Number(l) <= sl) { xp = isS ? Math.max(sl, Number(o)) * 1.002 : Math.min(sl, Number(o)) * 0.998; break; }
          if (j === startJ + 2880 - 1) xp = Number(c);
        }
        return (isS ? (entry - xp) / entry : (xp - entry) / entry) * 100 + (isS ? cf * 100 : -cf * 100) - 0.12;
      };
      add(`${code}_LONG_48h`, evalDir(false));
      add(`${code}_SHORT_48h`, evalDir(true));
      if (code === 'NEAR_EXHAUSTION' && fundRate < 0) add('NEAR_EXH_f<0_SHORT_48h', evalDir(true));
      if (code === 'SQUEEZE_TRAP' && oiChg < 0) add('SQZ_TRAP_oi<0_LONG_48h', evalDir(false));
      if (code === 'SQUEEZE_TRAP' && oiChg > 0) add('SQZ_TRAP_oi>0_LONG_48h', evalDir(false));
    }
  }));
}
console.log('\n=== 2. UNTOUCHED `stateMachine.js` STATES @ 48H (`SL6/cap35%`, 329 coins `30d 1m`, hourly dedup 24h) ===');
for (const [k, vs] of Object.entries(byState).sort()) {
  if (vs.length < 10) continue;
  const gP = vs.filter((x) => x > 0).reduce((s, x) => s + x, 0), gN = Math.abs(vs.filter((x) => x < 0).reduce((s, x) => s + x, 0));
  console.log(`  ${k.padEnd(28)} | n=${String(vs.length).padStart(4)} | avg ${mean(vs).toFixed(2).padStart(6)}% | WR ${(vs.filter(x=>x>0).length/vs.length*100).toFixed(1)}% | PF ${(gN>0?gP/gN:99).toFixed(2)}`);
}
