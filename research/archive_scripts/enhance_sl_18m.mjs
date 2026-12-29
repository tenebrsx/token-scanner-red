/**
 * 18-MONTH Experiment: Next-Level SL Enhancements on ORIG (n=271) & SNIPER (n=102)
 *
 * Tests 5 untested ideas side-by-side with exact post-signal cooldowns & REAL/STRESS friction:
 *   1. ATR-normalized early adverse spike (-1.5x, -2.0x, -2.5x 1h ATR inside 30m/60m)
 *   2. Time-decay plateau sweep (120/150/180/240m, mfe<2/3/4%, pnl<=-1/-2/-3%) + 50% partial decay
 *   3. Stop-hunt wick protection (close >= peakSL for 1/3/5m w/ hard +3% catastrophe stop)
 *   4. High-volume adverse push (price <= -2%/-3% while rolling 5m vol > 1.5x entry avg)
 *   5. Exact untested winner combos: TP_WIN + best SL on BOTH ORIG and SNIPER!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';
import { createTpState, evaluateTpBar } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/tpSystem.js';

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
        eq += open[i].pnl; if (eq > peak) peak = eq;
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

const TP_WIN = {
  flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 2.0,
  nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpConfirmBars: 1, nearTpScope: 'POST_TP1'
};

function simShortEnh(perp1m, startIdx, fMap, fr, peakSl, tp1Pct, tp2Pct, maxHoldMin, atrPct, opt) {
  const b0 = perp1m[startIdx];
  const entry = b0[1] * (1 - fr.entrySlip / 100);
  const tp1P = entry * (1 - tp1Pct / 100);
  const tp2P = entry * (1 - tp2Pct / 100);
  const hardSl = opt.wickCloseBars > 0 ? peakSl * (1 + (opt.catBufPct || 3) / 100) : peakSl;

  // Use tpSystem for TP + hardSl tracking
  let tpState = createTpState({
    side: 'SHORT', entryPrice: entry, slPrice: hardSl, tp1Price: tp1P, tp2Price: tp2P,
    entryTs: b0[0], atrPct, options: { ...(opt.tp || {}), maxHoldMin }
  });

  // Pre-entry 15m avg volume for volume-confirmed adverse push
  let baseVol = 0, baseN = 0;
  for (let k = Math.max(0, startIdx - 15); k < startIdx; k++) { baseVol += perp1m[k][5] || 0; baseN++; }
  const avgBaseVol = baseN > 0 && baseVol > 0 ? baseVol / baseN : 1;

  const end = Math.min(perp1m.length - 1, startIdx + maxHoldMin);
  let grossPct = 0, fundPct = 0, bestMfe = 0;
  let slCloseStreak = 0, decayPartialDone = false, exitTs = b0[0], exitReason = 'TIME_STOP', enhHits = 0;

  for (let j = startIdx; j <= end; j++) {
    const b = perp1m[j];
    const elapsed = j - startIdx;
    if (tpState.remaining > 0) {
      const f = fMap.get(b[0]); if (f) fundPct += f * 100 * tpState.remaining;
    }

    const tpRes = evaluateTpBar(tpState, { ts: b[0], open: b[1], high: b[2], low: b[3], close: b[4] });
    tpState = tpRes.state;
    for (const ev of tpRes.events) {
      let fp = ev.price;
      if (ev.reason === 'SL' || ev.reason === 'BE_STOP') fp = ev.price * (1 + fr.stopSlip / 100);
      else if (['TIME_STOP', 'FLAT_TP', 'NEAR_TP_BOUNCE'].includes(ev.reason)) fp = ev.price * (1 + fr.entrySlip / 100);
      grossPct += ((entry - fp) / entry) * 100 * ev.closeFrac;
      exitTs = ev.ts; exitReason = ev.reason;
    }
    if (tpRes.closed) break;

    bestMfe = tpState.bestMfePct;
    const pnl = ((entry - b[4]) / entry) * 100;
    if (tpState.tp1Done) continue; // dud-cutters only pre-TP1

    // 1) Wick-protected close >= peakSL confirmation (with hard catastrophe stop already in tpState)
    if (opt.wickCloseBars > 0) {
      if (b[4] >= peakSl) slCloseStreak++;
      else slCloseStreak = 0;
      if (slCloseStreak >= opt.wickCloseBars) {
        const fp = b[4] * (1 + fr.stopSlip / 100);
        grossPct += ((entry - fp) / entry) * 100 * tpState.remaining;
        exitTs = b[0]; exitReason = 'WICK_CLOSE_SL'; enhHits = 1;
        tpState = { ...tpState, remaining: 0, closed: true };
        break;
      }
    }

    // 2) ATR-normalized early adverse spike (or fixed spikePct)
    if (opt.spikeWinMin > 0 && elapsed <= opt.spikeWinMin) {
      const thr = opt.spikeAtrMult > 0 && atrPct > 0
        ? Math.min(10, Math.max(3.0, atrPct * opt.spikeAtrMult))
        : opt.spikePct;
      if (thr > 0 && pnl <= -thr) {
        const fp = b[4] * (1 + fr.stopSlip / 100);
        grossPct += ((entry - fp) / entry) * 100 * tpState.remaining;
        exitTs = b[0]; exitReason = 'ATR_SPIKE_SL'; enhHits = 1;
        tpState = { ...tpState, remaining: 0, closed: true };
        break;
      }
    }

    // 3) Volume-confirmed adverse push (last 5m vol > volMult * pre-entry avg & pnl <= -volLossPct)
    if (opt.volLossPct > 0 && elapsed >= 15 && elapsed <= 120 && pnl <= -opt.volLossPct) {
      let v5 = 0, n5 = 0;
      for (let k = Math.max(startIdx, j - 4); k <= j; k++) { v5 += perp1m[k][5] || 0; n5++; }
      if (n5 > 0 && (v5 / n5) >= avgBaseVol * opt.volMult) {
        const fp = b[4] * (1 + fr.stopSlip / 100);
        grossPct += ((entry - fp) / entry) * 100 * tpState.remaining;
        exitTs = b[0]; exitReason = 'VOL_PUSH_SL'; enhHits = 1;
        tpState = { ...tpState, remaining: 0, closed: true };
        break;
      }
    }

    // 4) Time-decay dud-cutter (full or 50% partial)
    if (opt.decayWinMin > 0 && elapsed >= opt.decayWinMin && bestMfe < opt.decayMaxMfe && pnl <= opt.decayMaxPnl) {
      if (opt.decayPartial > 0 && !decayPartialDone) {
        const slice = Math.min(tpState.remaining, opt.decayPartial);
        const fp = b[4] * (1 + fr.stopSlip / 100);
        grossPct += ((entry - fp) / entry) * 100 * slice;
        tpState = { ...tpState, remaining: tpState.remaining - slice };
        decayPartialDone = true; enhHits = 1;
        if (tpState.remaining <= 1e-9) { tpState = { ...tpState, closed: true }; exitTs = b[0]; exitReason = 'DECAY_PARTIAL'; break; }
      } else if (!(opt.decayPartial > 0)) {
        const fp = b[4] * (1 + fr.stopSlip / 100);
        grossPct += ((entry - fp) / entry) * 100 * tpState.remaining;
        exitTs = b[0]; exitReason = 'TIME_DECAY_SL'; enhHits = 1;
        tpState = { ...tpState, remaining: 0, closed: true };
        break;
      }
    }
  }

  if (!tpState.closed) {
    const last = perp1m[end];
    const fp = last[4] * (1 + fr.entrySlip / 100);
    grossPct += ((entry - fp) / entry) * 100 * tpState.remaining;
    exitTs = last[0];
  }
  return { net: grossPct + fundPct - fr.feeRt, exitTs, exitReason, enhHits };
}

const PROFILES = {
  BASE:              {},
  TP_WIN:            { tp: TP_WIN },

  // 1. ATR-normalized early spike
  ATRS_15_30m:       { spikeWinMin: 30, spikeAtrMult: 1.5 },
  ATRS_20_30m:       { spikeWinMin: 30, spikeAtrMult: 2.0 },
  ATRS_25_30m:       { spikeWinMin: 30, spikeAtrMult: 2.5 },
  ATRS_20_60m:       { spikeWinMin: 60, spikeAtrMult: 2.0 },
  SPK_30_L5:         { spikeWinMin: 30, spikePct: 5.0 },

  // 2. Time-decay plateau + 50% partial decay
  DEC_120_m3_n2:     { decayWinMin: 120, decayMaxMfe: 3.0, decayMaxPnl: -2.0 },
  DEC_150_m3_n2:     { decayWinMin: 150, decayMaxMfe: 3.0, decayMaxPnl: -2.0 },
  DEC_180_m3_n2:     { decayWinMin: 180, decayMaxMfe: 3.0, decayMaxPnl: -2.0 },
  DEC_210_m3_n2:     { decayWinMin: 210, decayMaxMfe: 3.0, decayMaxPnl: -2.0 },
  DEC_240_m3_n2:     { decayWinMin: 240, decayMaxMfe: 3.0, decayMaxPnl: -2.0 },
  DEC_180_m3_n2_P50: { decayWinMin: 180, decayMaxMfe: 3.0, decayMaxPnl: -2.0, decayPartial: 0.5 },
  DEC_180_m2_n1_P50: { decayWinMin: 180, decayMaxMfe: 2.0, decayMaxPnl: -1.0, decayPartial: 0.5 },
  DEC_240_m2_n1_P50: { decayWinMin: 240, decayMaxMfe: 2.0, decayMaxPnl: -1.0, decayPartial: 0.5 },

  // 3. Wick-protected close >= peakSL (catastrophe hard stop +3%)
  WICK_1m_c3:        { wickCloseBars: 1, catBufPct: 3 },
  WICK_3m_c3:        { wickCloseBars: 3, catBufPct: 3 },
  WICK_5m_c3:        { wickCloseBars: 5, catBufPct: 3 },

  // 4. Volume-confirmed adverse push
  VOLP_L3_15x:       { volLossPct: 3.0, volMult: 1.5 },
  VOLP_L4_15x:       { volLossPct: 4.0, volMult: 1.5 },
  VOLP_L4_20x:       { volLossPct: 4.0, volMult: 2.0 },

  // 5. Missing Champion Combos (TP_WIN + best SL rules!)
  TP_DEC180_m3n2:    { tp: TP_WIN, decayWinMin: 180, decayMaxMfe: 3.0, decayMaxPnl: -2.0 },
  TP_DEC180_P50:     { tp: TP_WIN, decayWinMin: 180, decayMaxMfe: 3.0, decayMaxPnl: -2.0, decayPartial: 0.5 },
  TP_SPK30_L5:       { tp: TP_WIN, spikeWinMin: 30, spikePct: 5.0 },
  TP_ATRS20_30m:     { tp: TP_WIN, spikeWinMin: 30, spikeAtrMult: 2.0 },
  TP_WICK3m:         { tp: TP_WIN, wickCloseBars: 3, catBufPct: 3 },
  TP_DEC180_WICK3m:  { tp: TP_WIN, decayWinMin: 180, decayMaxMfe: 3.0, decayMaxPnl: -2.0, wickCloseBars: 3, catBufPct: 3 },
  TP_SPK30_DEC240P:  { tp: TP_WIN, spikeWinMin: 30, spikePct: 5.0, decayWinMin: 240, decayMaxMfe: 2.0, decayMaxPnl: -1.0, decayPartial: 0.5 }
};

const VAULTS = [
  { label: 'H2_2025', dir: '/tmp/token_scanner_2025_h2', rosterFile: 'roster_h2_2025.json', mode: 'month', subList: ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], isGzip: true },
  { label: 'H1_2026', dir: '/tmp/token_scanner_2026_h1', rosterFile: 'roster_h1.json', mode: 'month', subList: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], isGzip: true },
  { label: 'Q3_2026', dir: '/tmp/token_scanner_90d_oos', rosterFile: 'roster_oos.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], isGzip: false },
  { label: 'Q4_2026', dir: '/tmp/token_scanner_90d', rosterFile: 'roster_90d.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], isGzip: false }
];

async function runSuite(title, tp1, tp2, maxHoldMin, pred) {
  const t0 = Date.now();
  const sets = [];
  for (const v of VAULTS) {
    const roster = JSON.parse(await fs.readFile(path.join(v.dir, v.rosterFile), 'utf8'));
    const symsSet = new Set();
    for (const k of v.subList) {
      const list = v.mode === 'month' ? roster.monthSymbols[k] : roster.chunkSymbols[k.ck];
      for (const s of list || []) symsSet.add(s);
    }
    const staticCtx = new Map();
    for (const sym of symsSet) {
      if (sym === 'BTCUSDT') continue;
      try {
        const k15 = JSON.parse(await fs.readFile(path.join(v.dir, 'klines15m', `${sym}.json`), 'utf8'));
        const fund = JSON.parse(await fs.readFile(path.join(v.dir, 'funding', `${sym}.json`), 'utf8'));
        const fMap = new Map(); for (const f of fund) fMap.set(Math.round(f.time / 60_000) * 60_000, f.rate);
        const hBars = build1hBars(k15);
        const hIdx = new Map(); for (let i = 0; i < hBars.length; i++) hIdx.set(hBars[i].time, i);
        staticCtx.set(sym, { k15, fund, fMap, hBars, hIdx });
      } catch {}
    }

    const vEvents = [];
    const totalSpan = (roster.endTs || 0) - (roster.startTs || 0);
    for (let idx = 0; idx < v.subList.length; idx++) {
      const item = v.subList[idx];
      let cStart, cEnd, syms, chunkPathDir;
      if (v.mode === 'month') {
        const [yr, mo] = item.split('-').map(Number);
        cStart = Date.UTC(yr, mo - 1, 1); cEnd = Date.UTC(yr, mo, 1) - 60_000;
        syms = roster.monthSymbols[item] || [];
        chunkPathDir = path.join(v.dir, 'chunks_1m', item);
      } else {
        cStart = roster.startTs + idx * (totalSpan / 3);
        cEnd = roster.startTs + (idx + 1) * (totalSpan / 3);
        syms = roster.chunkSymbols[item.ck] || [];
        chunkPathDir = path.join(v.dir, item.chunkDir, item.sub);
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
          if (v.isGzip) perp1m = JSON.parse(zlib.gunzipSync(await fs.readFile(path.join(chunkPathDir, `${sym}.json.gz`))).toString('utf8'));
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
          const res = {};
          for (const [k, opt] of Object.entries(PROFILES)) {
            res[k] = simShortEnh(perp1m, idx0 + 15, sc.fMap, FR_REAL, sl005, tp1, tp2, maxHoldMin, kr.atrPct, opt);
            res[`S_${k}`] = simShortEnh(perp1m, idx0 + 15, sc.fMap, FR_STRESS, sl005, tp1, tp2, maxHoldMin, kr.atrPct, opt);
          }
          vEvents.push({ vault: v.label, sym, entryTs: perp1m[idx0 + 15][0], slDistPct: ((sl005 - entryRef) / entryRef) * 100, res });
        }
      }
    }
    sets.push(applyCooldown(vEvents, 12));
  }

  const all = sets.flat();
  console.log(`\n=== ${title} (n=${all.length}, ${((Date.now() - t0) / 1000).toFixed(1)}s) | [H2'25 H1'26 Q3'26 Q4'26] ===`);
  for (const k of Object.keys(PROFILES)) {
    const sk = `S_${k}`;
    const wr = (all.filter((x) => x.res[k].net > 0).length / all.length) * 100;
    const pf = pfOf(all, k), spf = pfOf(all, sk);
    const isPf = pfOf([...sets[0], ...sets[1]], k), oosPf = pfOf([...sets[2], ...sets[3]], k);
    const pR = simPortfolio(all, k), pS = simPortfolio(all, sk);
    const hits = all.reduce((s, x) => s + (x.res[k].enhHits || 0), 0);
    const pfs = sets.map((s) => pfOf(s, k).toFixed(2)).join(' ');
    console.log(
      `  ${k.padEnd(18)} | WR:${wr.toFixed(1)}% | PF:${pf.toFixed(2)} S:${spf.toFixed(2)} | IS:${isPf.toFixed(2)} OOS:${oosPf.toFixed(2)} | Port:${pR.roi>=0?'+':''}${pR.roi.toFixed(0)}%(S:${pS.roi>=0?'+':''}${pS.roi.toFixed(0)}%) DD:${pR.dd.toFixed(1)}% | H:${String(hits).padStart(3)} | [${pfs}]`
    );
  }
}

async function main() {
  await runSuite('ORIG (-8/-18, 12h)', 8, 18, 720, (x) => x.chg24 >= 15 && x.ob >= 70 && x.vol >= 70);
  await runSuite('SNIPER (-8/-22, 24h)', 8, 22, 1440, (x) => x.ob >= 60 && x.vol >= 70 && x.mom < 90);
}

main().catch((e) => { console.error(e); process.exit(1); });
