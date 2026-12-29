/**
 * 18-MONTH Side-by-Side Comparison of ALL 5 TP System Optimizations:
 *   1. Baseline vs Fixed Flat-on-Profit (180m / 240m)
 *   2. ATR-normalized flat band (flatAtrMult = 0.6, 0.8, 1.0, 1.2)
 *   3. No-new-progress gate (flatRequireNoNewBestMin = 90, 120, 180)
 *   4. Profit-scaled patience (240m at >=+1%, faster 90m/120m/150m at >=+5%/+6%)
 *   5. Confirmed bounce (nearTpConfirmBars = 5, 10, 15) on BOTH & POST_TP1
 *   6. Best combined candidates side-by-side
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';
import { simulateTpTrade, TP_PRESETS } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/tpSystem.js';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

function getLatestFunding(arr, ts) {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time <= ts) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans >= 0 ? arr[ans].rate : 0;
}

function build1hBars(k15) {
  const out = [];
  let curH = -1, o = 0, h = -Infinity, l = Infinity, c = 0, v = 0;
  for (let i = 0; i < k15.length; i++) {
    const b = k15[i], hh = Math.floor(b[0] / HOUR_MS) * HOUR_MS;
    if (hh !== curH) {
      if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v });
      curH = hh; o = b[1]; h = b[2]; l = b[3]; c = b[4]; v = b[5] || 0;
    } else {
      if (b[2] > h) h = b[2];
      if (b[3] < l) l = b[3];
      c = b[4]; v += b[5] || 0;
    }
  }
  if (curH >= 0) out.push({ time: curH, open: o, high: h, low: l, close: c, volume: v });
  return out;
}

function applyCooldown(events, cdHours) {
  const out = [];
  const lastBySym = new Map();
  for (const e of [...events].sort((a, b) => a.entryTs - b.entryTs)) {
    if (e.entryTs >= (lastBySym.get(e.sym) || 0)) {
      out.push(e);
      lastBySym.set(e.sym, e.entryTs + cdHours * HOUR_MS);
    }
  }
  return out;
}

function simPortfolio(trades, key) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = 1000, peak = 1000, dd = 0;
  const open = [];
  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnl;
        if (eq > peak) peak = eq;
        const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
        open.splice(i, 1);
      }
    }
    if (open.length >= 4 || eq < 100) continue;
    const slFrac = Math.max(0.02, Math.abs(t.slDistPct) / 100);
    const margin = Math.min(eq * 0.25, (eq * 0.05) / (slFrac * 3));
    open.push({ exitTs: t.res[key].exitTs, pnl: margin * 3 * (t.res[key].net / 100) });
  }
  for (const o of open) {
    eq += o.pnl; if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
  }
  return { roi: ((eq - 1000) / 1000) * 100, dd };
}

function pfOf(arr, key) {
  if (!arr.length) return 0;
  const gw = arr.filter((x) => x.res[key].net > 0).reduce((s, x) => s + x.res[key].net, 0);
  const gl = Math.abs(arr.filter((x) => x.res[key].net <= 0).reduce((s, x) => s + x.res[key].net, 0));
  return gl > 0 ? gw / gl : (gw > 0 ? 99 : 0);
}

const PROFILES = {
  // 0. Baselines
  BASE:              TP_PRESETS.STRICT_CLASSIC,
  FP_180_b2_p2:      { flatEnabled: true, flatWindowMin: 180, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 2.0 },
  FP_240_b2_p1:      { flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 1.0 },
  FP_240_b2_p2:      { flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 2.0 },

  // 1. ATR-normalized flat band (1h ATR% * mult, clamped 1.0%..5.0%)
  ATR_06_180m_p1:    { flatEnabled: true, flatWindowMin: 180, flatAtrMult: 0.6, flatMinElapsedMin: 120, flatMinProfitPct: 1.0 },
  ATR_08_180m_p1:    { flatEnabled: true, flatWindowMin: 180, flatAtrMult: 0.8, flatMinElapsedMin: 120, flatMinProfitPct: 1.0 },
  ATR_10_180m_p1:    { flatEnabled: true, flatWindowMin: 180, flatAtrMult: 1.0, flatMinElapsedMin: 120, flatMinProfitPct: 1.0 },
  ATR_08_240m_p1:    { flatEnabled: true, flatWindowMin: 240, flatAtrMult: 0.8, flatMinElapsedMin: 120, flatMinProfitPct: 1.0 },
  ATR_10_240m_p1:    { flatEnabled: true, flatWindowMin: 240, flatAtrMult: 1.0, flatMinElapsedMin: 120, flatMinProfitPct: 1.0 },
  ATR_12_240m_p1:    { flatEnabled: true, flatWindowMin: 240, flatAtrMult: 1.2, flatMinElapsedMin: 120, flatMinProfitPct: 1.0 },

  // 2. No-new-progress gate (box width + no fresh MFE high/low for X min)
  NNB_180_nb120:     { flatEnabled: true, flatWindowMin: 180, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 1.0, flatRequireNoNewBestMin: 120 },
  NNB_180_nb180:     { flatEnabled: true, flatWindowMin: 180, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 1.0, flatRequireNoNewBestMin: 180 },
  NNB_120_nb120_b25: { flatEnabled: true, flatWindowMin: 120, flatBandPct: 2.5, flatMinElapsedMin: 60,  flatMinProfitPct: 1.0, flatRequireNoNewBestMin: 120 },
  NNB_180_nb180_b25: { flatEnabled: true, flatWindowMin: 180, flatBandPct: 2.5, flatMinElapsedMin: 120, flatMinProfitPct: 1.0, flatRequireNoNewBestMin: 180 },
  NNB_ONLY_180_p1:   { flatEnabled: true, flatWindowMin: 180, flatBandPct: 99,  flatMinElapsedMin: 120, flatMinProfitPct: 1.0, flatRequireNoNewBestMin: 180 },
  NNB_ONLY_240_p1:   { flatEnabled: true, flatWindowMin: 240, flatBandPct: 99,  flatMinElapsedMin: 120, flatMinProfitPct: 1.0, flatRequireNoNewBestMin: 240 },
  NNB_ONLY_240_p2:   { flatEnabled: true, flatWindowMin: 240, flatBandPct: 99,  flatMinElapsedMin: 120, flatMinProfitPct: 2.0, flatRequireNoNewBestMin: 240 },

  // 3. Profit-scaled patience (long wait at +1%, shorter wait at +5%/+6%)
  PSC_240_f5_120:    { flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 1.0, flatFastProfitPct: 5.0, flatFastWindowMin: 120 },
  PSC_240_f5_150:    { flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 1.0, flatFastProfitPct: 5.0, flatFastWindowMin: 150 },
  PSC_240_f6_120:    { flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 1.0, flatFastProfitPct: 6.0, flatFastWindowMin: 120 },
  PSC_240_f5_150_a8: { flatEnabled: true, flatWindowMin: 240, flatAtrMult: 0.8, flatMinElapsedMin: 120, flatMinProfitPct: 1.0, flatFastProfitPct: 5.0, flatFastWindowMin: 150 },

  // 4. Confirmed Near-TP Bounce (consecutive 1m closes filtering wicks!)
  NR_80_b2_c5:       { nearTpEnabled: true, nearTp1Frac: 0.80, nearTp2Frac: 0.80, bouncePct: 2.0, nearTpConfirmBars: 5,  nearTpScope: 'BOTH', nearTpAction: 'CLOSE_ALL' },
  NR_80_b2_c15:      { nearTpEnabled: true, nearTp1Frac: 0.80, nearTp2Frac: 0.80, bouncePct: 2.0, nearTpConfirmBars: 15, nearTpScope: 'BOTH', nearTpAction: 'CLOSE_ALL' },
  NR_85_b2_c10_T1:   { nearTpEnabled: true, nearTp1Frac: 0.85, nearTp2Frac: 0.85, bouncePct: 2.0, nearTpConfirmBars: 10, nearTpScope: 'BOTH', nearTpAction: 'TRIGGER_TP1' },
  NR_85_b2_c15_T1:   { nearTpEnabled: true, nearTp1Frac: 0.85, nearTp2Frac: 0.85, bouncePct: 2.0, nearTpConfirmBars: 15, nearTpScope: 'BOTH', nearTpAction: 'TRIGGER_TP1' },
  NRP_80_b3_c1:      { nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpConfirmBars: 1,  nearTpScope: 'POST_TP1' },
  NRP_80_b3_c5:      { nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpConfirmBars: 5,  nearTpScope: 'POST_TP1' },
  NRP_80_b3_c15:     { nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpConfirmBars: 15, nearTpScope: 'POST_TP1' },
  NRP_75_b3_c5:      { nearTpEnabled: true, nearTp2Frac: 0.75, bouncePct: 3.0, nearTpConfirmBars: 5,  nearTpScope: 'POST_TP1' },

  // 5. Combined Candidates
  C_FP240p1_NRP80c5: {
    flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 1.0,
    nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpConfirmBars: 5, nearTpScope: 'POST_TP1'
  },
  C_FP240p2_NRP80c5: {
    flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 2.0,
    nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpConfirmBars: 5, nearTpScope: 'POST_TP1'
  },
  C_ATR08_NRP80c5: {
    flatEnabled: true, flatWindowMin: 240, flatAtrMult: 0.8, flatMinElapsedMin: 120, flatMinProfitPct: 1.0,
    nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpConfirmBars: 5, nearTpScope: 'POST_TP1'
  },
  C_NNB240p2_NRP80c5:{
    flatEnabled: true, flatWindowMin: 240, flatBandPct: 99, flatMinElapsedMin: 120, flatMinProfitPct: 2.0, flatRequireNoNewBestMin: 240,
    nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpConfirmBars: 5, nearTpScope: 'POST_TP1'
  },
  C_PSC240_NRP80c5: {
    flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 1.0, flatFastProfitPct: 5.0, flatFastWindowMin: 150,
    nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpConfirmBars: 5, nearTpScope: 'POST_TP1'
  }
};

async function loadVault({ label, dir, rosterFile, mode, subList, isGzip }, tp1, tp2, maxHoldMin, pred) {
  const roster = JSON.parse(await fs.readFile(path.join(dir, rosterFile), 'utf8'));
  const symsSet = new Set();
  for (const k of subList) {
    const list = mode === 'month' ? roster.monthSymbols[k] : roster.chunkSymbols[k.ck];
    for (const s of list || []) symsSet.add(s);
  }
  const staticCtx = new Map();
  for (const sym of symsSet) {
    if (sym === 'BTCUSDT') continue;
    try {
      const k15 = JSON.parse(await fs.readFile(path.join(dir, 'klines15m', `${sym}.json`), 'utf8'));
      const fund = JSON.parse(await fs.readFile(path.join(dir, 'funding', `${sym}.json`), 'utf8'));
      const fMap = new Map(); for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
      const hBars = build1hBars(k15);
      const hIdx = new Map(); for (let i = 0; i < hBars.length; i++) hIdx.set(hBars[i].time, i);
      staticCtx.set(sym, { k15, fund, fMap, hBars, hIdx });
    } catch {}
  }

  const events = [];
  const totalSpan = (roster.endTs || 0) - (roster.startTs || 0);
  for (let idx = 0; idx < subList.length; idx++) {
    const item = subList[idx];
    let cStart, cEnd, syms, chunkPathDir;
    if (mode === 'month') {
      const [yr, mo] = item.split('-').map(Number);
      cStart = Date.UTC(yr, mo - 1, 1); cEnd = Date.UTC(yr, mo, 1) - 60_000;
      syms = roster.monthSymbols[item] || [];
      chunkPathDir = path.join(dir, 'chunks_1m', item);
    } else {
      cStart = roster.startTs + idx * (totalSpan / 3);
      cEnd = roster.startTs + (idx + 1) * (totalSpan / 3);
      syms = roster.chunkSymbols[item.ck] || [];
      chunkPathDir = path.join(dir, item.chunkDir, item.sub);
    }

    const cands = new Map();
    for (const sym of syms) {
      const sc = staticCtx.get(sym); if (!sc) continue;
      const { k15 } = sc;
      for (let i = 100; i < k15.length - 60; i++) {
        const b = k15[i], ts = b[0];
        if (ts < cStart || ts > cEnd || !roster.rosterByTime[ts]?.includes(sym)) continue;
        const chg24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
        if (chg24 < 12) continue;
        let peak24 = -Infinity;
        for (let j = i - 95; j <= i; j++) if (k15[j][2] > peak24) peak24 = k15[j][2];
        const dd = ((peak24 - b[4]) / peak24) * 100;
        const pdd = ((peak24 - k15[i - 1][4]) / peak24) * 100;
        if (dd >= 5 && pdd < 5) {
          if (!cands.has(sym)) cands.set(sym, []);
          cands.get(sym).push({ ts, closeTs: ts + BAR15_MS, peak24, chg24 });
        }
      }
    }

    for (const [sym, list] of cands.entries()) {
      const sc = staticCtx.get(sym);
      let perp1m;
      try {
        if (isGzip) perp1m = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(chunkPathDir, `${sym}.json.gz`))).toString('utf8'));
        else perp1m = JSON.parse(await fs.readFile(path.join(chunkPathDir, `${sym}.json`), 'utf8'));
      } catch { continue; }
      const p1Idx = new Map(); for (let z = 0; z < perp1m.length; z++) p1Idx.set(perp1m[z][0], z);

      for (const c of list) {
        const idx0 = p1Idx.get(c.closeTs);
        if (idx0 === undefined || idx0 + 80 >= perp1m.length) continue;
        const p15 = perp1m[idx0 + 14]?.[4];
        if (!p15 || ((c.peak24 - p15) / c.peak24) * 100 < 5) continue;

        const fundRate = getLatestFunding(sc.fund, c.ts);
        const fundPct = fundRate * 100;
        if (!(fundPct < 0 && fundPct > -0.05)) continue;

        const hi = sc.hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
        if (hi === undefined || hi < 25) continue;
        const kr = computeKrutonsMetrics(sc.hBars.slice(Math.max(0, hi - 210), hi + 1), { isHourly: true, fundingRate: fundRate });
        if (!kr.ready || !pred({ chg24: c.chg24, ob: kr.overboughtMR, vol: kr.volScore, mom: kr.momScore })) continue;

        const entryRef = perp1m[idx0 + 15][1];
        const sl005 = c.peak24 * 1.005;
        const atrPct = kr.atrPct || null;
        const res = {};
        for (const [k, opt] of Object.entries(PROFILES)) {
          res[k] = simulateTpTrade({
            bars1m: perp1m, startIdx: idx0 + 15, side: 'SHORT',
            slPrice: sl005, tp1Pct: tp1, tp2Pct: tp2, atrPct, fundingMap: sc.fMap,
            friction: FR_REAL, options: { ...opt, maxHoldMin }
          });
          res[`S_${k}`] = simulateTpTrade({
            bars1m: perp1m, startIdx: idx0 + 15, side: 'SHORT',
            slPrice: sl005, tp1Pct: tp1, tp2Pct: tp2, atrPct, fundingMap: sc.fMap,
            friction: FR_STRESS, options: { ...opt, maxHoldMin }
          });
        }
        events.push({ vault: label, sym, entryTs: perp1m[idx0 + 15][0], slDistPct: ((sl005 - entryRef) / entryRef) * 100, res });
      }
    }
  }
  return applyCooldown(events, 12);
}

const VAULTS = [
  { label: 'H2_2025', dir: '/tmp/token_scanner_2025_h2', rosterFile: 'roster_h2_2025.json', mode: 'month', subList: ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], isGzip: true },
  { label: 'H1_2026', dir: '/tmp/token_scanner_2026_h1', rosterFile: 'roster_h1.json', mode: 'month', subList: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], isGzip: true },
  { label: 'Q3_2026', dir: '/tmp/token_scanner_90d_oos', rosterFile: 'roster_oos.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], isGzip: false },
  { label: 'Q4_2026', dir: '/tmp/token_scanner_90d', rosterFile: 'roster_90d.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], isGzip: false }
];

async function runSuite(title, tp1, tp2, maxHoldMin, pred) {
  const t0 = Date.now();
  const sets = [];
  for (const v of VAULTS) sets.push(await loadVault(v, tp1, tp2, maxHoldMin, pred));
  const all = sets.flat();
  console.log(`\n=== ${title} (n=${all.length}, ${((Date.now() - t0) / 1000).toFixed(1)}s) | [H2'25 H1'26 Q3'26 Q4'26] ===`);
  for (const k of Object.keys(PROFILES)) {
    const sk = `S_${k}`;
    const wr = (all.filter((x) => x.res[k].net > 0).length / all.length) * 100;
    const pf = pfOf(all, k), spf = pfOf(all, sk);
    const isPf = pfOf([...sets[0], ...sets[1]], k), oosPf = pfOf([...sets[2], ...sets[3]], k);
    const pR = simPortfolio(all, k), pS = simPortfolio(all, sk);
    const fHits = all.filter((x) => x.res[k].fills.some((f) => f.reason === 'FLAT_TP')).length;
    const nHits = all.filter((x) => x.res[k].fills.some((f) => f.reason === 'NEAR_TP_BOUNCE')).length;
    const pfs = sets.map((s) => pfOf(s, k).toFixed(2)).join(' ');
    console.log(
      `  ${k.padEnd(19)} | WR:${wr.toFixed(1)}% | PF:${pf.toFixed(2)} S:${spf.toFixed(2)} | IS:${isPf.toFixed(2)} OOS:${oosPf.toFixed(2)} | Port:${pR.roi>=0?'+':''}${pR.roi.toFixed(0)}%(S:${pS.roi>=0?'+':''}${pS.roi.toFixed(0)}%) DD:${pR.dd.toFixed(1)}% | F:${String(fHits).padStart(2)} N:${String(nHits).padStart(2)} | [${pfs}]`
    );
  }
}

async function main() {
  await runSuite('ORIG (-8/-18, 12h)', 8, 18, 720, (x) => x.chg24 >= 15 && x.ob >= 70 && x.vol >= 70);
  await runSuite('SNIPER (-8/-22, 24h)', 8, 22, 1440, (x) => x.ob >= 60 && x.vol >= 70 && x.mom < 90);
}

main().catch((e) => { console.error(e); process.exit(1); });
