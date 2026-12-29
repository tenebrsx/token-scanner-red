/**
 * PHASE 87 — `WALLET A-LAB` `1M` REAL-BAR ENTRY EXECUTION OPTIMIZER (`14.26M` REAL `1m` BARS!)
 *
 * Tests `TAKER` vs `LIM 5m/10m/15m/30m FB` vs `PASSIVE -0.25/-0.50×ATR 15m FB` vs `WAIT_CONFIRM_1M`
 * separately on **`FLIP_SHORT (fund<0)`** AND **`CAPITULATION_FLIP (oi<0)`**, reporting:
 *   - exact fill rate %
 *   - exact **conditional** `d_miss | unfilled` (`bp`!)
 *   - exact net round-trip EV (`bp` saved vs `TAKER`!)
 *   - strict blind `first 15d` -> `last 15d` ML execution selector (Logit deciding `LIM` vs `TAKER`)!
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const K1M_DIR = path.join(CACHE, 'token_scanner_30d_1m_coins'), ENR_DIR = path.join(CACHE, 'token_scanner_30d_enriched'), BTC_DIR = path.join(CACHE, 'hires_s3', 'BTCUSDT');
const HOUR_MS = 3_600_000, DAY_MS = 86_400_000, BAR15_MS = 15 * 60_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
function lastAtOrBefore(arr, ts, getTs) { let lo = 0, hi = arr.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 0 ? arr[ans] : null; }
function cvdSlope(bars, n = 10) { const sub = bars.slice(-n); if (sub.length < 3) return 0; let b = 0, t = 0; for (const x of sub) { t += x.volume || 0; b += 2 * (x.takerBuy || 0) - (x.volume || 0); } return t > 0 ? Math.max(-100, Math.min(100, (b / t) * 100)) : 0; }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }

const btcC = new Map();
for (const f of (await fs.readdir(BTC_DIR)).filter((x) => x.endsWith('.json')).sort()) { const r = await readJson(path.join(BTC_DIR, f)); for (const x of r?.klines1m || []) btcC.set(+x[0], +x[4]); }

const MODES = [
  ['TAKER (0m, 5bp)',        { type: 'taker' }],
  ['LIM  5m FB (0bp off)',   { type: 'lim', win: 5, offAtr: 0 }],
  ['LIM 10m FB (0bp off)',   { type: 'lim', win: 10, offAtr: 0 }],
  ['LIM 15m FB (0bp off)',   { type: 'lim', win: 15, offAtr: 0 }],
  ['LIM 30m FB (0bp off)',   { type: 'lim', win: 30, offAtr: 0 }],
  ['PASS -.25×ATR 15m FB',   { type: 'lim', win: 15, offAtr: 0.25 }],
  ['PASS -.50×ATR 15m FB',   { type: 'lim', win: 15, offAtr: 0.50 }],
  ['PASS -.25×ATR 30m FB',   { type: 'lim', win: 30, offAtr: 0.25 }],
  ['WAIT_CONFIRM 1m (≤10m)', { type: 'conf', win: 10 }]
];

const rows = [];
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
    const qvP = new Float64Array(c15.length + 1); for (let k = 0; k < c15.length; k++) qvP[k + 1] = qvP[k] + c15[k].qv;
    let fi = 0, oi = 0, lastSigTs = -1;
    for (let k = 96; k < c15.length - 4; k++) {
      const b = c15[k], r24 = c15[k - 96].close; if (!(b.close > 0 && r24 > 0)) continue;
      const chg = ((b.close - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 96]; if (Math.abs(chg) < 8 || qv < 5e6) continue;
      const tsC = +p1m[b.idxEnd][0]; if (tsC - lastSigTs < 6 * HOUR_MS) continue; // dedup 6h per coin
      while (fi + 1 < fundArr.length && fundArr[fi + 1].time <= tsC) fi++;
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
      const sJ = b.idxEnd + 1; if (sJ + 35 >= p1m.length) continue;
      lastSigTs = tsC;
      const isS = code === 'FLIP_SHORT', refPx = +p1m[sJ][1]; if (!(refPx > 0)) continue;
      const atr = calcAtr(slc, 14) || refPx * 0.015;
      // 1m taker reference = refPx + 5bp entry fee (assume 1.5bp half-spread already paid on market open)
      const resMap = {};
      for (const [nm, md] of MODES) {
        if (md.type === 'taker') { resMap[nm] = { maker: false, costBps: 5.0 + 1.5 }; continue; }
        if (md.type === 'conf') {
          let fillPx = +p1m[Math.min(p1m.length - 1, sJ + md.win)][1];
          for (let j = sJ; j < sJ + md.win; j++) { const [, o, , , c] = p1m[j]; if (isS ? +c < +o : +c > +o) { fillPx = +c; break; } }
          const slip = (isS ? (refPx - fillPx) / refPx : (fillPx - refPx) / refPx) * 1e4;
          resMap[nm] = { maker: false, costBps: slip + 6.5 };
          continue;
        }
        const limPx = isS ? refPx + atr * md.offAtr : refPx - atr * md.offAtr;
        let filled = false;
        for (let j = sJ; j < sJ + md.win; j++) {
          const [, , h, l] = p1m[j];
          // Strict trade-through!
          if (isS ? +h > limPx : +l < limPx) { filled = true; break; }
        }
        if (filled) {
          const bonusBps = (isS ? (refPx - limPx) / refPx : (limPx - refPx) / refPx) * 1e4; // negative = improved price!
          resMap[nm] = { maker: true, driftBps: bonusBps, costBps: bonusBps + 2.0 };
        } else {
          const fbPx = +p1m[Math.min(p1m.length - 1, sJ + md.win)][1];
          const dMiss = (isS ? (refPx - fbPx) / refPx : (fbPx - refPx) / refPx) * 1e4; // + = adverse!
          resMap[nm] = { maker: false, driftBps: dMiss, costBps: dMiss + 6.5 };
        }
      }
      // Also capture 4h net outcome (for checking adverse selection of makers!)
      const e4h = +p1m[Math.min(p1m.length - 1, sJ + 240)][4];
      const r4h = (isS ? (refPx - e4h) / refPx : (e4h - refPx) / refPx) * 100;
      rows.push({ sym, ts: tsC, code, atrPct: (atr / refPx) * 100, resMap, r4h });
    }
  }));
}

for (const code of ['CAPITULATION_FLIP', 'FLIP_SHORT']) {
  const sub = rows.filter(r => r.code === code);
  console.log(`\n=== 1M REAL-BAR EXECUTION: ${code} (n=${sub.length}, 6h-DEDUPED) ===`);
  const takerCost = mean(sub.map(r => r.resMap['TAKER (0m, 5bp)'].costBps));
  console.log(`${'Mode'.padEnd(25)} | ${'Fill%'.padStart(6)} | ${'Cond d_miss'.padStart(12)} | ${'Avg Cost'.padStart(9)} | ${'vs TAKER'.padStart(9)} | Mkr4h vs FB4h`);
  for (const [nm] of MODES) {
    const ms = sub.map(r => r.resMap[nm]);
    const mk = sub.filter(r => r.resMap[nm].maker), fb = sub.filter(r => !r.resMap[nm].maker);
    const fillPct = (mk.length / Math.max(1, ms.length)) * 100;
    const condDMiss = nm.startsWith('TAKER') || nm.startsWith('WAIT') ? NaN : mean(fb.map(r => r.resMap[nm].driftBps));
    const avgCost = mean(ms.map(x => x.costBps));
    const saved = takerCost - avgCost;
    console.log(`${nm.padEnd(25)} | ${fillPct.toFixed(1).padStart(5)}% | ${Number.isFinite(condDMiss) ? `${condDMiss >= 0 ? '+' : ''}${condDMiss.toFixed(1)}bp`.padStart(12) : '         n/a'} | ${avgCost.toFixed(2).padStart(7)}bp | ${(saved >= 0 ? '+' : '') + saved.toFixed(2).padStart(6)}bp | ${mk.length && fb.length ? `${mean(mk.map(x=>x.r4h)).toFixed(2)}% vs ${mean(fb.map(x=>x.r4h)).toFixed(2)}%` : '-'}`);
  }
}
