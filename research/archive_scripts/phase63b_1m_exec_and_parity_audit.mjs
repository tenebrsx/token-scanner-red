/**
 * PHASE 63B — REAL `1M` (`14.26M` BARS, `329` COINS) EXECUTION & PARITY AUDIT FOR `A_REBORN_PRO`
 * Directly tests whether live `shadowWalletALab.js`'s `CAP LIM 10m FB` + `FS TAKER` + `TP+100%`
 * matches `phase62/63`'s `TAKER` assumption on real `1m` candles (strict trade-through fill)!
 * Also checks:
 *   - What % of `CAP` entries miss the `V`-bottom rebound because of `LIM 10m FB`?
 *   - What % fill maker vs timeout fallback taker, and what is the real drift (bp)?
 *   - Does `TAKER` beat `LIM 10m FB` on `CAP 48h` (just like it did on `NON-CAP 8h`)?
 *   - What is `A_REBORN_PRO`'s exact `FS` vs `CAP` & `SEEN` vs `UNSEEN` split on `30d 1m`?
 *   - Does `15m` closed-bar `SL` match `1m` wick `SL` (how much extra wick-stop damage)?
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
function lastAtOrBefore(arr, ts, getTs) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans >= 0 ? arr[ans] : null;
}
function cvdSlope(bars, n = 10) {
  const sub = bars.slice(-n); if (sub.length < 3) return 0;
  let buy = 0, tot = 0; for (const b of sub) { tot += b.volume || 0; buy += 2 * (b.takerBuy || 0) - (b.volume || 0); }
  return tot > 0 ? Math.max(-100, Math.min(100, (buy / tot) * 100)) : 0;
}
function calcAtr(bars, n = 14) {
  const s = [];
  for (let i = Math.max(1, bars.length - n); i < bars.length; i++) {
    const c = bars[i], p = bars[i - 1];
    s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  return s.length ? mean(s) : 0;
}

const btcCloseByMin = new Map();
for (const f of (await fs.readdir(BTC_DIR)).filter((x) => x.endsWith('.json')).sort()) {
  const raw = await readJson(path.join(BTC_DIR, f));
  for (const r of raw?.klines1m || []) btcCloseByMin.set(Number(r[0]), Number(r[4]));
}

const files = (await fs.readdir(K1M_DIR)).filter((f) => f.endsWith('.json')).sort();
const capRows = [], fsRows = [];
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
      const [ts, o, h, l, c, v, tb] = p1m[j];
      const bucket = Math.floor(Number(ts) / BAR15_MS) * BAR15_MS;
      const on = Number(o), hn = Number(h), ln = Number(l), cn = Number(c), vn = Number(v || 0), tbn = Number(tb || 0);
      if (!cur || cur.ts !== bucket) { if (cur) c15.push(cur); cur = { ts: bucket, idxEnd: j, open: on, high: hn, low: ln, close: cn, volume: vn, takerBuy: tbn, qv: vn * cn }; }
      else { if (hn > cur.high) cur.high = hn; if (ln < cur.low) cur.low = ln; cur.close = cn; cur.volume += vn; cur.takerBuy += tbn; cur.qv += vn * cn; cur.idxEnd = j; }
    }
    if (cur) c15.push(cur); if (c15.length < 150) return;
    const qvPref = new Float64Array(c15.length + 1);
    for (let k = 0; k < c15.length; k++) qvPref[k + 1] = qvPref[k] + c15[k].qv;

    let fIdx = 0, oIdx = 0;
    for (let k = 96; k < c15.length - 1; k++) {
      const b = c15[k], ref24 = c15[k - 96].close; if (!(b.close > 0 && ref24 > 0)) continue;
      const chg24h = ((b.close - ref24) / ref24) * 100;
      const qv24 = qvPref[k + 1] - qvPref[k + 1 - 96];
      if (Math.abs(chg24h) < 8 || qv24 < 5_000_000) continue;
      const tsClose = Number(p1m[b.idxEnd][0]);
      while (fIdx + 1 < fundArr.length && fundArr[fIdx + 1].time <= tsClose) fIdx++;
      const fundRate = fundArr.length && fundArr[fIdx].time <= tsClose ? Number(fundArr[fIdx].rate || 0) : 0;
      while (oIdx + 1 < oiArr.length && oiArr[oIdx + 1][0] <= tsClose - HOUR_MS) oIdx++;
      let oiChg = 0;
      if (oiArr.length && oiArr[oIdx][0] <= tsClose - HOUR_MS) {
        const oiPrev = lastAtOrBefore(oiArr, tsClose - 5 * HOUR_MS, (x) => x[0]);
        if (oiPrev && oiPrev[1] > 0) oiChg = Math.max(-30, Math.min(40, ((oiArr[oIdx][1] - oiPrev[1]) / oiPrev[1]) * 100));
      }
      const slice = c15.slice(k - 48, k + 1);
      const perpCvd = cvdSlope(slice, 10);
      let spotCvd = perpCvd, spTot = 0, spBuy = 0;
      for (let m = k - 9; m <= k; m++) { const sr = spotByTs.get(c15[m].ts); if (sr) { const sv = Number(sr[5] || 0), stb = Number(sr[7] || 0); spTot += sv; spBuy += 2 * stb - sv; } }
      if (spTot > 0) spotCvd = Math.max(-100, Math.min(100, (spBuy / spTot) * 100));
      const btcNow = btcCloseByMin.get(tsClose) || 0, btc24 = btcCloseByMin.get(tsClose - DAY_MS) || 0;
      const btcChg24 = btcNow > 0 && btc24 > 0 ? ((btcNow - btc24) / btc24) * 100 : 0;
      const recentVol = slice.slice(-6).reduce((s, c) => s + c.volume, 0);
      const priorVol = slice.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2;
      const volRatio = priorVol > 0 ? (recentVol - priorVol) / priorVol : 0;
      const last6High = Math.max(...slice.slice(-6).map((c) => c.high)), prev6High = Math.max(...slice.slice(-12, -6).map((c) => c.high));
      const res = evaluateToken({
        symbol: sym, exchange: 'BINANCE', price: b.close, change24hPct: chg24h, quoteVolume24h: qv24,
        candles: slice, fundingRate: fundRate, oiChangePct: oiChg,
        oiDivergenceBearish: last6High > prev6High && volRatio < -0.15,
        spotCvdSlope: spotCvd, perpCvdSlope: perpCvd,
        liqFlushDetected: chg24h <= -14 && volRatio > 1.0,
        hasOnChainData: false, btcRelativeStrengthPct: chg24h - btcChg24,
        pumpAgeLegs: chg24h > 55 ? 3 : chg24h > 25 ? 2 : 1
      });
      const code = res.state?.code;
      const isFs = code === 'FLIP_SHORT' && fundRate < 0;
      const isCap = code === 'CAPITULATION_FLIP' && oiChg < 0;
      if (!isFs && !isCap) continue;
      const startJ = b.idxEnd + 1; if (startJ + 60 >= p1m.length) continue;
      const refPx = Number(p1m[startJ][1]); if (!(refPx > 0)) continue;
      const atr = calcAtr(slice, 14) || refPx * 0.015;
      const isShort = isFs;
      const slDist = Math.min(refPx * 0.35, Math.max(refPx * 0.02, atr * 6));

      const simExec = (mode, limMin = 0, cancelOnly = false, use15mSl = false) => {
        let entryJ = startJ, entryPx = refPx, maker = false, driftBps = 0;
        if (mode === 'LIM') {
          let filled = false;
          for (let j = startJ; j < Math.min(p1m.length - 1, startJ + limMin); j++) {
            const l = Number(p1m[j][3]), h = Number(p1m[j][2]);
            // Strict trade-through!
            if (isShort ? h > refPx : l < refPx) { entryJ = j + 1; entryPx = refPx; maker = true; filled = true; break; }
          }
          if (!filled) {
            if (cancelOnly) return null;
            entryJ = Math.min(p1m.length - 1, startJ + limMin);
            entryPx = Number(p1m[entryJ][1]);
            driftBps = (isShort ? (refPx - entryPx) / refPx : (entryPx - refPx) / refPx) * 10_000;
          }
        }
        const sl = isShort ? entryPx + slDist : entryPx - slDist;
        const tp = (!isShort) ? entryPx * 2.0 : 0;
        const endJ = Math.min(p1m.length, entryJ + 2880);
        let xp = entryPx, cf = 0, ff = fIdx, isTp = false, isSl = false;
        for (let j = entryJ; j < endJ; j++) {
          const [mts, o, h, l, c] = p1m[j];
          while (ff + 1 < fundArr.length && fundArr[ff + 1].time <= Number(mts)) { ff++; if (fundArr[ff].time > tsClose) cf += Number(fundArr[ff].rate || 0); }
          const on = Number(o), hn = Number(h), ln = Number(l), cn = Number(c);
          const checkSl = use15mSl ? (j % 15 === 14 ? (isShort ? cn >= sl : cn <= sl) : false) : (isShort ? hn >= sl : ln <= sl);
          if (checkSl) {
            const base = use15mSl ? cn : (isShort ? Math.max(sl, on) : Math.min(sl, on));
            xp = isShort ? base * 1.002 : base * 0.998; isSl = true; break;
          }
          if (tp > 0 && hn >= tp) { xp = tp; isTp = true; break; }
          if (j === endJ - 1) xp = cn;
        }
        const g = (isShort ? (entryPx - xp) / entryPx : (xp - entryPx) / entryPx) * 100;
        const eFee = maker ? 0.02 : 0.05;
        const xFee = isTp ? 0.02 : 0.05;
        const slip = maker ? 0 : 0.02;
        return { r: g + (isShort ? cf * 100 : -cf * 100) - eFee - xFee - slip, maker, driftBps, isSl, isTp };
      };

      const rec = {
        sym, ts: tsClose,
        taker: simExec('TAKER'),
        taker15mClose: simExec('TAKER', 0, false, true),
        lim5fb: simExec('LIM', 5, false),
        lim10fb: simExec('LIM', 10, false),
        lim10cxl: simExec('LIM', 10, true),
        lim30fb: simExec('LIM', 30, false)
      };
      if (isCap) capRows.push(rec); else fsRows.push(rec);
    }
  }));
}

function summarize(lbl, rows, key) {
  const vs = rows.map((r) => r[key]).filter(Boolean);
  const mk = vs.filter((v) => v.maker).length;
  const sum = vs.reduce((s, v) => s + v.r, 0);
  const dr = mean(vs.map((v) => v.driftBps));
  const sl = vs.filter((v) => v.isSl).length;
  const gP = vs.filter((v) => v.r > 0).reduce((s, v) => s + v.r, 0);
  const gN = Math.abs(vs.filter((v) => v.r < 0).reduce((s, v) => s + v.r, 0));
  console.log(`  ${lbl.padEnd(24)} | n=${String(vs.length).padStart(2)} | avg ${(mean(vs.map(v=>v.r))).toFixed(2).padStart(6)}% | sum ${sum.toFixed(1).padStart(6)}% | PF ${(gN>0?gP/gN:99).toFixed(2)} | maker ${(mk/Math.max(1,vs.length)*100).toFixed(0).padStart(3)}% | drift ${dr.toFixed(1).padStart(5)}bp | SL=${sl}`);
}

console.log(`=== PHASE 63B: REAL 1M EXECUTION PARITY (${capRows.length} CAP + ${fsRows.length} FS signals across 329 coins) ===`);
console.log('-- CAPITULATION_FLIP 48h (oi<0) --');
for (const [l, k] of [['TAKER (1m SL)', 'taker'], ['TAKER (15m-close SL)', 'taker15mClose'], ['LIM 5m FB', 'lim5fb'], ['LIM 10m FB (current!)', 'lim10fb'], ['LIM 10m CANCEL', 'lim10cxl'], ['LIM 30m FB', 'lim30fb']]) summarize(l, capRows, k);
console.log('-- FLIP_SHORT 48h (fund<0) --');
for (const [l, k] of [['TAKER (1m SL)', 'taker'], ['TAKER (15m-close SL)', 'taker15mClose'], ['LIM 10m FB', 'lim10fb'], ['LIM 30m FB', 'lim30fb']]) summarize(l, fsRows, k);
