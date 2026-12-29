/**
 * PHASE 65C — BLIND `329`-COIN `30D 1M` (`14.26M` BARS) VERIFICATION OF:
 *   `5%×20s` vs `10%×10s` vs `12.5%×8s` AND `SL=6x cap35%` vs `SL=8x cap50%`!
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
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function lastAtOrBefore(arr, ts, getTs) { let lo = 0, hi = arr.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 0 ? arr[ans] : null; }
function cvdSlope(bars, n = 10) { const sub = bars.slice(-n); if (sub.length < 3) return 0; let b = 0, t = 0; for (const x of sub) { t += x.volume || 0; b += 2 * (x.takerBuy || 0) - (x.volume || 0); } return t > 0 ? Math.max(-100, Math.min(100, (b / t) * 100)) : 0; }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

const btcCloseByMin = new Map();
for (const f of (await fs.readdir(BTC_DIR)).filter((x) => x.endsWith('.json')).sort()) {
  const raw = await readJson(path.join(BTC_DIR, f));
  for (const r of raw?.klines1m || []) btcCloseByMin.set(Number(r[0]), Number(r[4]));
}
const files = (await fs.readdir(K1M_DIR)).filter((f) => f.endsWith('.json')).sort();
const sigs = [];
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
    let fIdx = 0, oIdx = 0;
    for (let k = 96; k < c15.length - 1; k++) {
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
      if (!((code === 'FLIP_SHORT' && fundRate < 0) || (code === 'CAPITULATION_FLIP' && oiChg < 0))) continue;
      const startJ = b.idxEnd + 1; if (startJ + 30 >= p1m.length) continue;
      const entry = Number(p1m[startJ][1]); if (!(entry > 0)) continue;
      const atr = calcAtr(slice, 14) || entry * 0.015, isShort = code === 'FLIP_SHORT';
      const eval1m = (slAtr, slCapPct) => {
        const slDist = Math.min(entry * slCapPct, Math.max(entry * 0.02, atr * slAtr));
        const sl = isShort ? entry + slDist : entry - slDist;
        const tp = !isShort ? entry * 2.0 : 0;
        const endJ = Math.min(p1m.length, startJ + 2880);
        let xp = entry, cf = 0, ei = endJ - startJ - 1, ff = fIdx, isTp = false, isSl = false;
        for (let j = startJ; j < endJ; j++) {
          const [mts, o, h, l, c] = p1m[j];
          while (ff + 1 < fundArr.length && fundArr[ff + 1].time <= Number(mts)) { ff++; if (fundArr[ff].time > tsClose) cf += Number(fundArr[ff].rate || 0); }
          const on = Number(o), hn = Number(h), ln = Number(l), cn = Number(c);
          if (isShort ? hn >= sl : ln <= sl) { const base = isShort ? Math.max(sl, on) : Math.min(sl, on); xp = isShort ? base * 1.002 : base * 0.998; ei = j - startJ; isSl = true; break; }
          if (tp > 0 && hn >= tp) { xp = tp; isTp = true; ei = j - startJ; break; }
          if (j === endJ - 1) xp = cn;
        }
        const g = (isShort ? (entry - xp) / entry : (xp - entry) / entry) * 100;
        return { r: g + (isShort ? cf * 100 : -cf * 100) - (isTp ? 0.07 : 0.12), exitTs: Number(p1m[startJ + ei][0]), isSl };
      };
      sigs.push({ sym, ts: tsClose, o6: eval1m(6, 0.35), o8: eval1m(8, 0.50) });
    }
  }));
}
sigs.sort((a, b) => a.ts - b.ts);
console.log(`=== PHASE 65C: BLIND 30D 1M CHECK (${sigs.length} signals, 329 coins) ===`);
function run(lbl, key, maxOpen, pctEq) {
  let eq = 1000, pk = 1000, dd = 0, sls = 0; const open = [], act = new Set(), cd = new Map(), closed = [];
  const fl = (ts) => { for (let i = open.length - 1; i >= 0; i--) if (open[i].exitTs <= ts) { eq += open[i].pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / pk * 100); cd.set(open[i].sym, open[i].exitTs + 24 * HOUR_MS); act.delete(open[i].sym); closed.push(open[i]); open.splice(i, 1); } };
  for (const s of sigs) { fl(s.ts); if (act.has(s.sym) || (cd.get(s.sym) || 0) > s.ts || open.length >= maxOpen) continue; const m = eq * pctEq; const used = open.reduce((a, o) => a + o.m, 0); if (m < 10 || eq - used < m) continue; if (s[key].isSl) sls++; act.add(s.sym); open.push({ sym: s.sym, exitTs: s[key].exitTs, m, pnl: Math.max(-m, m * (s[key].r / 100)) }); }
  fl(Infinity);
  console.log(`  ${lbl.padEnd(32)} | tr=${String(closed.length).padStart(2)} sl=${String(sls).padStart(2)} | $1k->$${eq.toFixed(0)} (${eq>=1000?'+':''}${((eq-1000)/10).toFixed(1)}%) | DD ${dd.toFixed(1)}%`);
}
run('5%×20s  SL6/cap35% (current PRO)', 'o6', 20, 0.05);
run('5%×20s  SL8/cap50%', 'o8', 20, 0.05);
run('10%×10s SL6/cap35%', 'o6', 10, 0.10);
run('10%×10s SL8/cap50%', 'o8', 10, 0.10);
run('12.5%×8s SL6/cap35%', 'o6', 8, 0.125);
run('12.5%×8s SL8/cap50%', 'o8', 8, 0.125);
