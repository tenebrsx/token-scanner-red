/**
 * PHASE 97 — FULL `18M` (`113.94M` REAL `1m` BARS) `1m` ACTIVE-MONITOR & ENTRY-ML DATASET EXTRACTOR
 *
 * Captures ALL `PROXY`-CVD `Wallet A` trades across `H2_25 | H1_26 | Q3_26 | Q4_26` (`12h`-deduped for ML training,
 * `1h`-deduped for portfolio simulation!):
 *   - `FLIP_SHORT` (`fund < 0`)
 *   - `CAPITULATION_FLIP` (`oi4h < 0`)
 *   - `STRONG_SHORT` inverted → `LONG 48h` (`fund >= +1bp`)
 * Extracts BOTH:
 *   1. Rich strictly-causal ENTRY features (real `takerBuy`, `volSurge`, `whale`, `retail`, `wick`, `btcRel`, `oi4h`, `fl`, `br`)
 *   2. Real **`1m` intra-trade snapshots** across `1m`..`48h` (every `15m` for first `6h`, every `30m` to `24h`, every `60m` to `48h`,
 *      **PLUS** minute-by-minute `[1,2,3,5,10,15,20,25,30,45,60]` for early `1m`-ping vs `5m` vs `15m` vs `1h` showdown!)
 *      with REAL `1m` `takerBuyImb`, `mom1m/5m/15m/1h/4h`, `volRatio`, `mfe/mae/giveback`, `slLeft`, `cumFundR`, `flushNow`, `brNow`!
 *   3. Exact `48h` AND `72h` forward labels (`G0` AND `G20`) so we test BOTH **PULL OUT** AND **KEEP PUSHING (48h → 72h)**!
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { computeCandleCVDProxy } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/microstructure.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const OUT = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase97_1m_monitor_data.json';
const BAR15_MS = 15 * 60_000, HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function read1m(fp) { try { const b = await fs.readFile(fp); return JSON.parse((fp.endsWith('.gz') ? zlib.gunzipSync(b) : b).toString('utf8')); } catch { return null; } }
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function lastAtOrBefore(arr, ts, getTs) { let lo = 0, hi = arr.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 0 ? arr[ans] : null; }

const ERAS = [
  { id: 'H2_25', root: path.join(CACHE, 'token_scanner_2025_h2'), metrics: 'metrics_h2_2025', chunks: ['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((c) => path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', c)), minTs: Date.UTC(2025, 6, 1), maxTs: Date.UTC(2026, 0, 1) },
  { id: 'H1_26', root: path.join(CACHE, 'token_scanner_2026_h1'), metrics: 'metrics_h1',      chunks: ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((c) => path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', c)), minTs: Date.UTC(2026, 0, 1), maxTs: Date.UTC(2026, 6, 1) },
  { id: 'Q3_26', root: path.join(CACHE, 'token_scanner_90d_oos'), metrics: 'metrics90d',      chunks: ['c1', 'c2', 'c3'].map((c) => path.join(CACHE, 'token_scanner_90d_oos/chunks_1m', c)), minTs: Date.UTC(2026, 6, 1), maxTs: Date.UTC(2026, 8, 27) },
  { id: 'Q4_26', root: path.join(CACHE, 'token_scanner_90d'),     metrics: 'metrics90d',      chunks: ['c1', 'c2', 'c3'].map((c) => path.join(CACHE, 'token_scanner_90d/chunks_v2', c)),     minTs: Date.UTC(2026, 8, 27), maxTs: Date.UTC(2026, 11, 25) }
];

const gCnt = new Map(), fCnt = new Map(), tCnt = new Map(), btcMap = new Map();
for (const era of ERAS) {
  const kDir = path.join(era.root, 'klines15m');
  const files = (await fs.readdir(kDir)).filter((f) => f.endsWith('.json'));
  const btcArr = await readJson(path.join(kDir, 'BTCUSDT.json'));
  if (Array.isArray(btcArr)) for (const b of btcArr) btcMap.set(Math.floor(+b[0] / BAR15_MS) * BAR15_MS, +b[4]);
  for (let i = 0; i < files.length; i += 30) {
    await Promise.all(files.slice(i, i + 30).map(async (f) => {
      const sym = f.replace('.json', ''); if (isExcludedResMomSymbol(sym)) return;
      const arr = await readJson(path.join(kDir, f)); if (!Array.isArray(arr) || arr.length < 100) return;
      for (let k = 96; k < arr.length; k++) {
        const ts = Math.floor(+arr[k][0] / BAR15_MS) * BAR15_MS;
        if (ts < era.minTs || ts >= era.maxTs) continue;
        const c = +arr[k][4], p = +arr[k - 96][4]; if (!(c > 0 && p > 0)) continue;
        const chg = ((c - p) / p) * 100;
        tCnt.set(ts, (tCnt.get(ts) || 0) + 1);
        if (chg > 0) gCnt.set(ts, (gCnt.get(ts) || 0) + 1);
        if (chg <= -8) fCnt.set(ts, (fCnt.get(ts) || 0) + 1);
      }
    }));
  }
}
const brAt = (ts) => { const t = tCnt.get(ts) || 0; return t >= 20 ? ((gCnt.get(ts) || 0) / t) * 100 : 50; };
const flAt = (ts) => { const t = tCnt.get(ts) || 0; return t >= 20 ? ((fCnt.get(ts) || 0) / t) * 100 : 0; };

async function resolveChunkFiles(chunkDirs) {
  const symMap = new Map();
  for (let ci = 0; ci < chunkDirs.length; ci++) {
    for (const f of await fs.readdir(chunkDirs[ci])) {
      if (!f.endsWith('.json.gz') && !f.endsWith('.json')) continue;
      const sym = f.replace(/\.json(\.gz)?$/, '');
      if (isExcludedResMomSymbol(sym)) continue;
      if (!symMap.has(sym)) symMap.set(sym, []);
      symMap.get(sym).push({ ci, fp: path.join(chunkDirs[ci], f) });
    }
  }
  return symMap;
}

// Monitor ping minutes: ultra-dense 1m..60m, 15m grid to 6h, 30m grid to 24h, 60m grid to 48h (also ping every 5m check!)
const PING_MINS = new Set([
  1, 2, 3, 5, 8, 10, 15, 20, 25, 30, 40, 45, 50, 60,
  75, 90, 105, 120, 150, 180, 210, 240, 270, 300, 330, 360,
  420, 480, 540, 600, 660, 720, 840, 960, 1080, 1200, 1320, 1440,
  1560, 1680, 1800, 1920, 2040, 2160, 2280, 2400, 2520, 2640, 2760
]);

const trades = [];
let totalBars = 0;
for (const era of ERAS) {
  console.log(`Extracting 1m monitor paths: ${era.id}...`);
  const symMap = await resolveChunkFiles(era.chunks);
  const syms = [...symMap.keys()].sort();
  for (let i = 0; i < syms.length; i += 10) {
    await Promise.all(syms.slice(i, i + 10).map(async (sym) => {
      const files = symMap.get(sym).sort((a, b) => a.ci - b.ci);
      const [mRaw, fRaw] = await Promise.all([readJson(path.join(era.root, era.metrics, `${sym}.json`)), readJson(path.join(era.root, 'funding', `${sym}.json`))]);
      const parts = await Promise.all(files.map((x) => read1m(x.fp)));
      const p1m = []; let lastTs = -1;
      for (const arr of parts) if (Array.isArray(arr)) for (const r of arr) { const ts = +r[0]; if (ts > lastTs && +r[4] > 0) { p1m.push(r); lastTs = ts; } }
      if (p1m.length < 4500) return;
      totalBars += p1m.length;
      const fundArr = Array.isArray(fRaw) ? fRaw.map((x) => ({ time: +(x.time ?? x[0]), rate: +(x.rate ?? x[1]) })).filter((x) => x.time > 0 && Number.isFinite(x.rate)).sort((a, b) => a.time - b.time) : [];
      const oiArr = mRaw?.oi1h ? Object.entries(mRaw.oi1h).map(([t, v]) => [+t, +v]).filter((x) => x[0] > 0 && x[1] > 0).sort((a, b) => a[0] - b[0]) : [];
      const whArr = mRaw?.whale1h ? Object.entries(mRaw.whale1h).map(([t, v]) => [+t, +v]).sort((a, b) => a[0] - b[0]) : [];
      const rtArr = mRaw?.retail1h ? Object.entries(mRaw.retail1h).map(([t, v]) => [+t, +v]).sort((a, b) => a[0] - b[0]) : [];

      // Prefix sums for O(1) real 1m takerBuy imbalance & volume ratio!
      const n1 = p1m.length;
      const volP = new Float64Array(n1 + 1), tbP = new Float64Array(n1 + 1);
      for (let j = 0; j < n1; j++) { volP[j + 1] = volP[j] + +(p1m[j][5] || 0); tbP[j + 1] = tbP[j] + +(p1m[j][6] || 0); }
      const tImb = (a, b) => { const lo = Math.max(0, a), hi = Math.min(n1, b); const v = volP[hi] - volP[lo]; const tb = tbP[hi] - tbP[lo]; return v > 0 ? ((2 * tb - v) / v) : 0; };
      const vSum = (a, b) => volP[Math.min(n1, b)] - volP[Math.max(0, a)];

      const c15 = []; let cur = null;
      for (let j = 0; j < n1; j++) {
        const b = p1m[j], ts = +b[0], bt = Math.floor(ts / BAR15_MS) * BAR15_MS;
        const o = +b[1], h = +b[2], l = +b[3], c = +b[4], v = +(b[5] || 0), tb = +(b[6] || 0);
        if (!cur || cur.ts !== bt) { if (cur) c15.push(cur); cur = { ts: bt, idxEnd: j, open: o, high: h, low: l, close: c, volume: v, takerBuy: tb, qv: v * c }; }
        else { if (h > cur.high) cur.high = h; if (l < cur.low) cur.low = l; cur.close = c; cur.volume += v; cur.takerBuy += tb; cur.qv += v * c; cur.idxEnd = j; }
      }
      if (cur) c15.push(cur);
      if (c15.length < 120) return;
      const qvP = new Float64Array(c15.length + 1); for (let k = 0; k < c15.length; k++) qvP[k + 1] = qvP[k] + c15[k].qv;

      let fi = 0, oi = 0; const lastSig = {};
      for (let k = 96; k < c15.length - 1; k++) {
        const b = c15[k]; if (b.ts < era.minTs || b.ts >= era.maxTs) continue;
        const r24 = c15[k - 96].close; if (!(b.close > 0 && r24 > 0)) continue;
        const chg = ((b.close - r24) / r24) * 100, qv = qvP[k + 1] - qvP[k + 1 - 96];
        if (Math.abs(chg) < 8 || qv < 5e6) continue;
        const tsC = +p1m[b.idxEnd][0];
        while (fi + 1 < fundArr.length && fundArr[fi + 1].time <= tsC) fi++;
        const fr = fundArr.length && fundArr[fi].time <= tsC ? fundArr[fi].rate : 0;
        while (oi + 1 < oiArr.length && oiArr[oi + 1][0] <= tsC - HOUR_MS) oi++;
        let oic = 0; if (oiArr.length && oiArr[oi][0] <= tsC - HOUR_MS) { const prev = lastAtOrBefore(oiArr, tsC - 5 * HOUR_MS, (x) => x[0]); if (prev && prev[1] > 0) oic = Math.max(-30, Math.min(40, ((oiArr[oi][1] - prev[1]) / prev[1]) * 100)); }
        const slc = c15.slice(k - 48, k + 1);
        const proxyCvd = computeCandleCVDProxy(slc, 10).normalizedSlope;
        const bn = btcMap.get(b.ts) || 0, b24 = btcMap.get(b.ts - DAY_MS) || 0;
        const rv = slc.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
        const code = evaluateToken({ symbol: sym, exchange: 'BT', price: b.close, change24hPct: chg, quoteVolume24h: qv, candles: slc, fundingRate: fr, oiChangePct: oic, oiDivergenceBearish: Math.max(...slc.slice(-6).map((c) => c.high)) > Math.max(...slc.slice(-12, -6).map((c) => c.high)) && vr < -0.15, spotCvdSlope: proxyCvd, perpCvdSlope: proxyCvd, liqFlushDetected: chg <= -14 && vr > 1.0, hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0), pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1 }).state?.code;

        const isF = code === 'FLIP_SHORT' && fr < 0;
        const isC = code === 'CAPITULATION_FLIP' && oic < 0;
        const isSS = code === 'STRONG_SHORT' && fr >= 0.0001; // >= +1bp
        if (!isF && !isC && !isSS) continue;
        if (tsC - (lastSig[code] || 0) < HOUR_MS) continue;
        lastSig[code] = tsC;

        const isS = isF; // CAP and SS_INV are LONG!
        const sJ = b.idxEnd + 1; if (sJ + 60 >= n1) continue;
        const atr = calcAtr(slc, 14) || b.close * 0.015;
        const open0 = +p1m[sJ][1]; if (!(open0 > 0)) continue;
        const dist = Math.min(open0 * 0.50, Math.max(open0 * 0.02, atr * 8));
        const sl = isS ? open0 + dist : open0 - dist, tp = isC ? open0 * 2 : 0;

        // Entry features (strictly <= tsC!)
        const lo48 = Math.min(...slc.map((c) => c.low)), hi48 = Math.max(...slc.map((c) => c.high));
        const lastC = slc.at(-1), range15 = Math.max(1e-12, lastC.high - lastC.low);
        const wh = lastAtOrBefore(whArr, tsC - HOUR_MS, (x) => x[0]);
        const rt = lastAtOrBefore(rtArr, tsC - HOUR_MS, (x) => x[0]);
        const dirSign = isS ? -1 : 1;
        const entryF = {
          chg: Number(chg.toFixed(2)),
          atrPct: Number(((atr / b.close) * 100).toFixed(3)),
          logQv: Number(Math.log10(qv).toFixed(2)),
          fundBps: Number((fr * 1e4).toFixed(2)),
          oic: Number(oic.toFixed(2)),
          br: Number(brAt(b.ts).toFixed(1)),
          fl: Number(flAt(b.ts).toFixed(1)),
          cvdProxy: Number(proxyCvd.toFixed(1)),
          tImb15: Number((tImb(sJ - 15, sJ) * dirSign).toFixed(3)),
          tImb60: Number((tImb(sJ - 60, sJ) * dirSign).toFixed(3)),
          volSurge: Number((vSum(sJ - 15, sJ) / Math.max(1e-9, vSum(sJ - 180, sJ - 15) / 11)).toFixed(2)),
          ret1h: Number((((b.close - c15[Math.max(0, k - 4)].close) / Math.max(1e-12, c15[Math.max(0, k - 4)].close)) * 100 * dirSign).toFixed(2)),
          ret4h: Number((((b.close - c15[Math.max(0, k - 16)].close) / Math.max(1e-12, c15[Math.max(0, k - 16)].close)) * 100 * dirSign).toFixed(2)),
          distLoAtr: Number(((b.close - lo48) / Math.max(1e-12, atr)).toFixed(2)),
          distHiAtr: Number(((hi48 - b.close) / Math.max(1e-12, atr)).toFixed(2)),
          closePos15: Number((((lastC.close - lastC.low) / range15)).toFixed(3)),
          whMinusRt: wh && rt ? Number((wh[1] - rt[1]).toFixed(3)) : null,
          btcRel24: Number((chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0)).toFixed(2))
        };

        // Run real 1m path up to 48h (plus 72h hold-extension label!)
        const e48 = Math.min(n1, sJ + 2880), e72 = Math.min(n1, sJ + 4320);
        let ff = fi, cf = 0, mfe = 0, mae = 0, ex48 = null, ex48G20 = null, ex72 = null;
        const snaps = [];
        for (let j = sJ; j < e72; j++) {
          const bar = p1m[j], mts = +bar[0], o = +bar[1], h = +bar[2], l = +bar[3], c = +bar[4];
          while (ff + 1 < fundArr.length && fundArr[ff + 1].time <= mts) { ff++; if (fundArr[ff].time > tsC) cf += fundArr[ff].rate; }
          const fav = isS ? (open0 - l) / open0 * 100 : (h - open0) / open0 * 100;
          const adv = isS ? (h - open0) / open0 * 100 : (open0 - l) / open0 * 100;
          if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
          const fAcc = isS ? cf * 100 : -cf * 100;
          const slHit = isS ? h >= sl : l <= sl;
          const tpHit = tp > 0 && h >= tp;
          const ageM = j - sJ;
          if (slHit) {
            const xp0 = isS ? Math.max(sl, o) * 1.002 : Math.min(sl, o) * 0.998;
            const xp20 = isS ? Math.max(sl, o) * 1.205 : Math.min(sl, o) * 0.795;
            const r0 = (isS ? (open0 - xp0) / open0 : (xp0 - open0) / open0) * 100 + fAcc - 0.12;
            const r20 = (isS ? (open0 - xp20) / open0 : (xp20 - open0) / open0) * 100 + fAcc - 0.50;
            if (!ex48) { ex48 = [Number(r0.toFixed(2)), mts, 'S']; ex48G20 = [Number(r20.toFixed(2)), mts]; }
            ex72 = [Number(r0.toFixed(2)), mts, 'S'];
            break;
          }
          if (tpHit) {
            const r0 = 100 - cf * 100 - 0.09, r20 = 100 - cf * 100 - 0.45;
            if (!ex48) { ex48 = [Number(r0.toFixed(2)), mts, 'T']; ex48G20 = [Number(r20.toFixed(2)), mts]; }
            ex72 = [Number(r0.toFixed(2)), mts, 'T'];
            break;
          }
          if (!ex48 && PING_MINS.has(ageM)) {
            const curR = (isS ? (open0 - c) / open0 : (c - open0) / open0) * 100;
            const m1 = ageM >= 1 ? ((c - +p1m[j - 1][4]) / +p1m[j - 1][4]) * 100 * dirSign : 0;
            const m5 = ageM >= 5 ? ((c - +p1m[j - 5][4]) / +p1m[j - 5][4]) * 100 * dirSign : m1;
            const m15 = ageM >= 15 ? ((c - +p1m[j - 15][4]) / +p1m[j - 15][4]) * 100 * dirSign : m5;
            const m60 = ageM >= 60 ? ((c - +p1m[j - 60][4]) / +p1m[j - 60][4]) * 100 * dirSign : m15;
            const m240 = ageM >= 240 ? ((c - +p1m[j - 240][4]) / +p1m[j - 240][4]) * 100 * dirSign : m60;
            const slL = (isS ? (sl - c) : (c - sl)) / open0 * 100;
            const b15 = Math.floor(mts / BAR15_MS) * BAR15_MS;
            const vr15 = vSum(j - 15, j + 1) / Math.max(1e-9, vSum(j - 75, j - 15) / 4);
            // [ageM, curR, mfe, mae, m1, m5, m15, m60, m240, tImb5, tImb15, tImb60, vr15, slL, fAcc, flNow, brNow, mts]
            snaps.push([ageM, +curR.toFixed(2), +mfe.toFixed(2), +mae.toFixed(2), +m1.toFixed(2), +m5.toFixed(2), +m15.toFixed(2), +m60.toFixed(2), +m240.toFixed(2), +(tImb(j - 5, j + 1) * dirSign).toFixed(3), +(tImb(j - 15, j + 1) * dirSign).toFixed(3), +(tImb(j - 60, j + 1) * dirSign).toFixed(3), +Math.min(20, vr15).toFixed(2), +slL.toFixed(2), +fAcc.toFixed(2), +flAt(b15).toFixed(1), +brAt(b15).toFixed(1), mts]);
          }
          if (!ex48 && j === e48 - 1) {
            const gR = (isS ? (open0 - c) / open0 : (c - open0) / open0) * 100;
            ex48 = [Number((gR + fAcc - 0.12).toFixed(2)), mts, 'E'];
            ex48G20 = [Number((gR + fAcc - 0.50).toFixed(2)), mts];
          }
          if (j === e72 - 1) {
            const gR = (isS ? (open0 - c) / open0 : (c - open0) / open0) * 100;
            ex72 = [Number((gR + fAcc - 0.12).toFixed(2)), mts, 'E'];
          }
        }
        if (!ex48) continue;
        trades.push({ era: era.id, sym, ts: tsC, code, isS: isS ? 1 : 0, e: entryF, ex48, ex48G20, ex72: ex72 || ex48, snaps });
      }
    }));
  }
  console.log(`  ${era.id} done (bars=${(totalBars / 1e6).toFixed(1)}M, trades=${trades.length})`);
}

trades.sort((a, b) => a.ts - b.ts);
await fs.writeFile(OUT, JSON.stringify({ totalBars, trades }));
console.log(`SAVED ${(totalBars / 1e6).toFixed(2)}M real 1m bars -> ${trades.length} full 1m-monitor trades -> ${OUT}`);
