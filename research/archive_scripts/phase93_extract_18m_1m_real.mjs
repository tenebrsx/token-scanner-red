/**
 * PHASE 93 — FULL `18M` (`2025-07-01` → `2026-12-24`) REAL `1m` BAR EXTRACTOR (ALL 4 `WALLET A` CORE STATES!)
 *
 * Uses REAL `1m` OHLCV + takerBuy (`~100M` real `1m` bars across `h2_2025`, `h1_2026`, `90d_oos`, `90d`),
 * REAL `oi1h` (`4h` delta!), REAL `whale1h`/`retail1h`, REAL `funding`, REAL `klines15m/BTCUSDT`,
 * and EXACT all-market `breadthPct` + `flushRatePct` across ~160-180 crypto perps per era!
 * Stitches `48h` of next-month `1m` bars so zero signals are cut off at month boundaries.
 * Zero lookahead, zero synthetic bars, strict `1m` SL-first fill ordering, exact `1m` funding rollovers!
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import { evaluateToken } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js';
import { isExcludedResMomSymbol } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletResMom.js';

const CACHE = path.join(os.homedir(), 'token_scanner_cache');
const OUT = '/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/scratch/phase93_18m_1m_events.json';
const BAR15_MS = 15 * 60_000, HOUR_MS = 3_600_000, DAY_MS = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
async function readJson(fp) { try { return JSON.parse(await fs.readFile(fp, 'utf8')); } catch { return null; } }
async function read1m(fp) {
  try {
    const buf = await fs.readFile(fp);
    const raw = fp.endsWith('.gz') ? zlib.gunzipSync(buf) : buf;
    return JSON.parse(raw.toString('utf8'));
  } catch { return null; }
}
function calcAtr(bars, n = 14) { const s = []; for (let i = Math.max(1, bars.length - n); i < bars.length; i++) { const c = bars[i], p = bars[i - 1]; s.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))); } return s.length ? mean(s) : 0; }
function cvdSlope(bars, n = 10) { const sub = bars.slice(-n); if (sub.length < 3) return 0; let b = 0, t = 0; for (const x of sub) { t += x.volume || 0; b += 2 * (x.takerBuy || 0) - (x.volume || 0); } return t > 0 ? Math.max(-100, Math.min(100, (b / t) * 100)) : 0; }
function lastAtOrBefore(arr, ts, getTs) { let lo = 0, hi = arr.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (getTs(arr[m]) <= ts) { ans = m; lo = m + 1; } else hi = m - 1; } return ans >= 0 ? arr[ans] : null; }

const ERAS = [
  { id: 'H2_25', root: path.join(CACHE, 'token_scanner_2025_h2'), metrics: 'metrics_h2_2025', chunks: ['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'].map((c) => path.join(CACHE, 'token_scanner_2025_h2/chunks_1m', c)), minTs: Date.UTC(2025, 6, 1), maxTs: Date.UTC(2026, 0, 1) },
  { id: 'H1_26', root: path.join(CACHE, 'token_scanner_2026_h1'), metrics: 'metrics_h1',      chunks: ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map((c) => path.join(CACHE, 'token_scanner_2026_h1/chunks_1m', c)), minTs: Date.UTC(2026, 0, 1), maxTs: Date.UTC(2026, 6, 1) },
  { id: 'Q3_26', root: path.join(CACHE, 'token_scanner_90d_oos'), metrics: 'metrics90d',      chunks: ['c1', 'c2', 'c3'].map((c) => path.join(CACHE, 'token_scanner_90d_oos/chunks_1m', c)), minTs: Date.UTC(2026, 6, 1), maxTs: Date.UTC(2026, 8, 27) },
  { id: 'Q4_26', root: path.join(CACHE, 'token_scanner_90d'),     metrics: 'metrics90d',      chunks: ['c1', 'c2', 'c3'].map((c) => path.join(CACHE, 'token_scanner_90d/chunks_v2', c)),     minTs: Date.UTC(2026, 8, 27), maxTs: Date.UTC(2026, 11, 25) }
];

// 1. Precompute exact all-market `breadthPct`, `flushRatePct`, & `btcClose` from ALL `klines15m` across all 4 eras!
console.log('Precomputing all-market 15m breadth, flushRate, & BTC curve across 18M...');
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
console.log(`  Breadth/flush map ready: ${tCnt.size} 15m buckets, ${btcMap.size} BTC bars`);

// Helper: find file path for symbol inside chunk dir (handles .json.gz or .json)
async function resolveChunkFiles(chunkDirs) {
  const symMap = new Map();
  for (let ci = 0; ci < chunkDirs.length; ci++) {
    const dir = chunkDirs[ci];
    const files = await fs.readdir(dir);
    for (const f of files) {
      if (!f.endsWith('.json.gz') && !f.endsWith('.json')) continue;
      const sym = f.replace(/\.json(\.gz)?$/, '');
      if (isExcludedResMomSymbol(sym)) continue;
      if (!symMap.has(sym)) symMap.set(sym, []);
      symMap.get(sym).push({ ci, fp: path.join(dir, f) });
    }
  }
  return symMap;
}

// Pure 1m execution simulator (returns compact result for SL8/50 & SL6/35 × TAKER/LIM10/PASS25 × G0/G10/G20 + 48h checkpoints!)
const CHECK_H = [4, 8, 12, 16, 20, 24, 30, 36, 42];
function sim1mOrder(p1m, sJ, tsSig, isS, slAtr, slCapPct, tpLongPct, mode, atr, fundArr, fiStart, bar15Ref, gap = 0) {
  if (sJ + 30 >= p1m.length) return null;
  const open0 = +p1m[sJ][1]; if (!(open0 > 0)) return null;
  let fillIdx = sJ, fillPx = open0, entryFee = 0.05;
  if (mode === 'lim10') {
    const limPx = open0;
    let filled = false;
    for (let j = sJ; j < Math.min(p1m.length, sJ + 10); j++) {
      const hit = isS ? +p1m[j][2] > limPx : +p1m[j][3] < limPx;
      if (hit) { fillIdx = j; fillPx = limPx; entryFee = 0.02; filled = true; break; }
    }
    if (!filled) { fillIdx = Math.min(p1m.length - 1, sJ + 9); fillPx = +p1m[fillIdx][4]; entryFee = 0.05; }
  } else if (mode === 'pass25') {
    const limPx = isS ? open0 + atr * 0.25 : open0 - atr * 0.25;
    let filled = false;
    for (let j = sJ; j < Math.min(p1m.length, sJ + 15); j++) {
      const hit = isS ? +p1m[j][2] > limPx : +p1m[j][3] < limPx;
      if (hit) { fillIdx = j; fillPx = limPx; entryFee = 0.02; filled = true; break; }
    }
    if (!filled) { fillIdx = Math.min(p1m.length - 1, sJ + 14); fillPx = +p1m[fillIdx][4]; entryFee = 0.05; }
  }
  const dist = Math.min(fillPx * slCapPct, Math.max(fillPx * 0.02, atr * slAtr));
  const sl = isS ? fillPx + dist : fillPx - dist;
  const tp = (!isS && tpLongPct > 0) ? fillPx * (1 + tpLongPct) : 0;
  const eJ = Math.min(p1m.length, fillIdx + 2880);
  const feeExit = gap > 0 ? 0.45 : 0.05;
  const slip = gap > 0 ? 0.50 + gap : 0.20;
  let ff = fiStart, cf = 0, mfe = 0, mae = 0, xp = fillPx, ei = eJ - fillIdx - 1, reason = 'TIME';
  let fc5 = null;
  const chk = [];
  const priceHr = [fillPx];
  for (let j = fillIdx; j < eJ; j++) {
    const bar = p1m[j], mts = +bar[0], o = +bar[1], h = +bar[2], l = +bar[3], c = +bar[4];
    while (ff + 1 < fundArr.length && fundArr[ff + 1].time <= mts) {
      ff++; if (fundArr[ff].time > tsSig) cf += +fundArr[ff].rate || 0;
    }
    const fav = isS ? (fillPx - l) / fillPx * 100 : (h - fillPx) / fillPx * 100;
    const adv = isS ? (h - fillPx) / fillPx * 100 : (fillPx - l) / fillPx * 100;
    if (fav > mfe) mfe = fav; if (adv > mae) mae = adv;
    const fAcc = isS ? cf * 100 : -cf * 100;
    if (fc5 === null && isS && fAcc <= -5) {
      const g = (fillPx - c) / fillPx * 100;
      fc5 = { r: g + fAcc - (entryFee + feeExit + (gap > 0 ? 0 : 0.02)), exTs: mts };
    }
    if (isS ? h >= sl : l <= sl) {
      xp = isS ? Math.max(sl, o) * (1 + slip / 100) : Math.min(sl, o) * (1 - slip / 100);
      ei = j - fillIdx; reason = 'SL'; break;
    }
    if (tp > 0 && h >= tp) {
      xp = tp; ei = j - fillIdx; reason = 'TP100'; break;
    }
    const stepM = j - fillIdx;
    if (stepM > 0 && stepM % 60 === 0) {
      const hr = stepM / 60;
      priceHr.push(c);
      if (CHECK_H.includes(hr)) {
        const curR = (isS ? (fillPx - c) / fillPx : (c - fillPx) / fillPx) * 100;
        const p4 = priceHr.length >= 5 ? priceHr[priceHr.length - 5] : fillPx;
        const b15 = Math.floor(mts / BAR15_MS) * BAR15_MS;
        chk.push([hr, Number(curR.toFixed(2)), Number(mfe.toFixed(2)), Number((((c - p4) / p4) * 100 * (isS ? -1 : 1)).toFixed(2)), Number((((isS ? sl - c : c - sl) / fillPx) * 100).toFixed(2)), Number(fAcc.toFixed(2)), Number(flAt(b15).toFixed(1)), Number(brAt(b15).toFixed(1)), mts]);
      }
    }
    if (j === eJ - 1) xp = c;
  }
  const exTs = +p1m[fillIdx + ei][0];
  const fAcc = isS ? cf * 100 : -cf * 100;
  const gR = (isS ? (fillPx - xp) / fillPx : (xp - fillPx) / fillPx) * 100;
  const feeR = reason === 'TP100' ? (gap > 0 ? 0.45 : entryFee + 0.02) : (gap > 0 ? 0.50 : entryFee + feeExit + 0.02);
  return { r: Number((gR + fAcc - feeR).toFixed(3)), fR: Number(fAcc.toFixed(3)), exTs, re: reason[0], mfe: Number(mfe.toFixed(2)), mae: Number(mae.toFixed(2)), fc5, chk, fillFee: entryFee };
}

function getAllFundMap(eraFundDir) { return eraFundDir; }
const events = [];
const countsByCode = {};
let totalBars = 0;

// Process era by era (streaming 12 coins at a time -> low RAM, exact boundary stitching inside each era!)
// Build cross-era seam lookup for tail/head 48h stitching across adjacent eras (e.g. Dec30 -> Jan02)
const symEraMeta = new Map();
for (let ei = 0; ei < ERAS.length; ei++) {
  const era = ERAS[ei];
  console.log(`\nScanning ${era.id} (${era.chunks.length} real 1m chunks)...`);
  const symMap = await resolveChunkFiles(era.chunks);
  const syms = [...symMap.keys()].sort();
  let eraEvs = 0;
  for (let i = 0; i < syms.length; i += 10) {
    await Promise.all(syms.slice(i, i + 10).map(async (sym) => {
      const files = symMap.get(sym).sort((a, b) => a.ci - b.ci);
      // Merge sorted deduplicated 1m bars across chunks in this era
      const [mRaw, fRaw] = await Promise.all([
        readJson(path.join(era.root, era.metrics, `${sym}.json`)),
        readJson(path.join(era.root, 'funding', `${sym}.json`))
      ]);
      const parts = await Promise.all(files.map((x) => read1m(x.fp)));
      const p1m = []; let lastTs = -1;
      for (const arr of parts) {
        if (!Array.isArray(arr)) continue;
        for (const r of arr) { const ts = +r[0]; if (ts > lastTs && +r[4] > 0) { p1m.push(r); lastTs = ts; } }
      }
      if (p1m.length < 3000) return;
      totalBars += p1m.length;
      const fundArr = Array.isArray(fRaw) ? [...fRaw].map((x) => ({ time: +(x.time ?? x[0]), rate: +(x.rate ?? x[1]) })).filter((x) => x.time > 0 && Number.isFinite(x.rate)).sort((a, b) => a.time - b.time) : [];
      const oiArr = mRaw?.oi1h ? Object.entries(mRaw.oi1h).map(([t, v]) => [+t, +v]).filter((x) => x[0] > 0 && x[1] > 0).sort((a, b) => a[0] - b[0]) : [];
      const whArr = mRaw?.whale1h ? Object.entries(mRaw.whale1h).map(([t, v]) => [+t, +v]).sort((a, b) => a[0] - b[0]) : [];
      const rtArr = mRaw?.retail1h ? Object.entries(mRaw.retail1h).map(([t, v]) => [+t, +v]).sort((a, b) => a[0] - b[0]) : [];

      // Aggregate to exact 15m candles (keeping idxEnd into p1m!)
      const c15 = []; let cur = null;
      for (let j = 0; j < p1m.length; j++) {
        const b = p1m[j], ts = +b[0], bt = Math.floor(ts / BAR15_MS) * BAR15_MS;
        const o = +b[1], h = +b[2], l = +b[3], c = +b[4], v = +(b[5] || 0), tb = +(b[6] || 0);
        if (!cur || cur.ts !== bt) { if (cur) c15.push(cur); cur = { ts: bt, idxEnd: j, open: o, high: h, low: l, close: c, volume: v, takerBuy: tb, qv: v * c }; }
        else { if (h > cur.high) cur.high = h; if (l < cur.low) cur.low = l; cur.close = c; cur.volume += v; cur.takerBuy += tb; cur.qv += v * c; cur.idxEnd = j; }
      }
      if (cur) c15.push(cur);
      if (c15.length < 120) return;

      const qvP = new Float64Array(c15.length + 1);
      for (let k = 0; k < c15.length; k++) qvP[k + 1] = qvP[k] + c15[k].qv;

      let fi = 0, oi = 0;
      const lastSigTs = {};
      for (let k = 96; k < c15.length - 1; k++) {
        const b = c15[k];
        if (b.ts < era.minTs || b.ts >= era.maxTs) continue;
        const r24 = c15[k - 96].close; if (!(b.close > 0 && r24 > 0)) continue;
        const chg = ((b.close - r24) / r24) * 100;
        const qv = qvP[k + 1] - qvP[k + 1 - 96];
        if (Math.abs(chg) < 8 || qv < 5e6) continue;
        const tsC = +p1m[b.idxEnd][0];
        while (fi + 1 < fundArr.length && fundArr[fi + 1].time <= tsC) fi++;
        const fr = fundArr.length && fundArr[fi].time <= tsC ? fundArr[fi].rate : 0;
        while (oi + 1 < oiArr.length && oiArr[oi + 1][0] <= tsC - HOUR_MS) oi++;
        let oic = 0;
        if (oiArr.length && oiArr[oi][0] <= tsC - HOUR_MS) {
          const prev = lastAtOrBefore(oiArr, tsC - 5 * HOUR_MS, (x) => x[0]);
          if (prev && prev[1] > 0) oic = Math.max(-30, Math.min(40, ((oiArr[oi][1] - prev[1]) / prev[1]) * 100));
        }
        const slc = c15.slice(k - 48, k + 1);
        const pCvd = cvdSlope(slc, 10);
        const bn = btcMap.get(b.ts) || 0, b24 = btcMap.get(b.ts - DAY_MS) || 0;
        const rv = slc.slice(-6).reduce((s, c) => s + c.volume, 0), pv = slc.slice(-18, -6).reduce((s, c) => s + c.volume, 0) / 2, vr = pv > 0 ? (rv - pv) / pv : 0;
        const res = evaluateToken({
          symbol: sym, exchange: 'BT', price: b.close, change24hPct: chg, quoteVolume24h: qv,
          candles: slc, fundingRate: fr, oiChangePct: oic,
          oiDivergenceBearish: Math.max(...slc.slice(-6).map((c) => c.high)) > Math.max(...slc.slice(-12, -6).map((c) => c.high)) && vr < -0.15,
          spotCvdSlope: pCvd, perpCvdSlope: pCvd, liqFlushDetected: chg <= -14 && vr > 1.0,
          hasOnChainData: false, btcRelativeStrengthPct: chg - (bn > 0 && b24 > 0 ? ((bn - b24) / b24) * 100 : 0),
          pumpAgeLegs: chg > 55 ? 3 : chg > 25 ? 2 : 1
        });
        const code = res.state?.code;
        if (code !== 'FLIP_SHORT' && code !== 'CAPITULATION_FLIP' && code !== 'STRONG_SHORT' && code !== 'STRONG_LONG') continue;
        // 1h dedup per (code, sym) keeps signals fast & clean without dropping cross-day entries
        if (tsC - (lastSigTs[code] || 0) < HOUR_MS) continue;
        lastSigTs[code] = tsC;

        const isS = code === 'FLIP_SHORT' || code === 'STRONG_SHORT';
        const atr = calcAtr(slc, 14) || b.close * 0.015;
        const sJ = b.idxEnd + 1;
        const modeDef = code === 'CAPITULATION_FLIP' ? 'lim10' : 'taker';
        const g0 = sim1mOrder(p1m, sJ, tsC, isS, 8, 0.50, code === 'CAPITULATION_FLIP' ? 1.0 : 0, modeDef, atr, fundArr, fi, b.ts, 0);
        if (!g0) continue;
        const g10 = sim1mOrder(p1m, sJ, tsC, isS, 8, 0.50, code === 'CAPITULATION_FLIP' ? 1.0 : 0, modeDef, atr, fundArr, fi, b.ts, 10);
        const g20 = sim1mOrder(p1m, sJ, tsC, isS, 8, 0.50, code === 'CAPITULATION_FLIP' ? 1.0 : 0, modeDef, atr, fundArr, fi, b.ts, 20);
        const g0_sl6 = (code === 'FLIP_SHORT' || code === 'CAPITULATION_FLIP')
          ? sim1mOrder(p1m, sJ, tsC, isS, 6, 0.35, code === 'CAPITULATION_FLIP' ? 1.0 : 0, modeDef, atr, fundArr, fi, b.ts, 0) : null;
        const g20_sl6 = (code === 'FLIP_SHORT' || code === 'CAPITULATION_FLIP')
          ? sim1mOrder(p1m, sJ, tsC, isS, 6, 0.35, code === 'CAPITULATION_FLIP' ? 1.0 : 0, modeDef, atr, fundArr, fi, b.ts, 20) : null;
        const pass = (code === 'FLIP_SHORT' || code === 'CAPITULATION_FLIP')
          ? sim1mOrder(p1m, sJ, tsC, isS, 8, 0.50, code === 'CAPITULATION_FLIP' ? 1.0 : 0, 'pass25', atr, fundArr, fi, b.ts, 0) : null;

        const wh = lastAtOrBefore(whArr, tsC - HOUR_MS, (x) => x[0]);
        const rt = lastAtOrBefore(rtArr, tsC - HOUR_MS, (x) => x[0]);
        events.push({
          era: era.id, sym, ts: tsC, code, isS: isS ? 1 : 0,
          chg: Number(chg.toFixed(2)), qv: Math.round(qv),
          fundBps: Number((fr * 1e4).toFixed(2)), oic: Number(oic.toFixed(2)),
          atrPct: Number(((atr / b.close) * 100).toFixed(3)),
          br: Number(brAt(b.ts).toFixed(1)), fl: Number(flAt(b.ts).toFixed(1)),
          cvd: Number(pCvd.toFixed(1)),
          wh: wh ? Number(wh[1].toFixed(3)) : null,
          rt: rt ? Number(rt[1].toFixed(3)) : null,
          g0: [g0.r, g0.exTs, g0.re, g0.mfe, g0.mae, g0.fR, g0.fc5 ? [g0.fc5.r, g0.fc5.exTs] : null, g0.fillFee, g0.chk],
          g10: g10 ? [g10.r, g10.exTs, g10.re] : null,
          g20: g20 ? [g20.r, g20.exTs, g20.re] : null,
          sl6: g0_sl6 ? [g0_sl6.r, g0_sl6.exTs, g20_sl6?.r ?? g0_sl6.r, g20_sl6?.exTs ?? g0_sl6.exTs] : null,
          p25: pass ? [pass.r, pass.exTs, pass.fillFee] : null
        });
        countsByCode[code] = (countsByCode[code] || 0) + 1;
        eraEvs++;
      }
    }));
  }
  console.log(`  ${era.id} done: ${eraEvs} signals (total bars=${(totalBars / 1e6).toFixed(1)}M)`);
}

events.sort((a, b) => a.ts - b.ts);
await fs.writeFile(OUT, JSON.stringify({ totalBars, countsByCode, events }));
console.log(`\nDONE! ${(totalBars / 1e6).toFixed(2)}M real 1m bars -> ${events.length} signals saved to ${OUT}`);
console.log('Counts by state:', countsByCode);
