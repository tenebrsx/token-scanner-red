/**
 * 18-MONTH Backtest of SNIPER v2 (+12% Precision & +10% Max Profit) AND Unified ORIG+SNIPER v2
 * at `3x leverage | 10% risk cap | 33% max margin cap` (vs `5% | 25%` control).
 *
 * Also checks:
 *   - WITH vs WITHOUT SPK_30_L5 (honesty check on those 7 hits!)
 *   - Exact $1,000 -> End Equity, Net Profit, Stress Profit, Max DD, Liqs
 *   - Separate 12M (H2'25+H1'26), 6M Blind OOS (Q3'26+Q4'26), 18M, 30d Blind, and 7d Blind!
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';
import { simulateTpSlTrade } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/slSystem.js';

const HOUR_MS = 3_600_000;
const BAR15_MS = 900_000;
const FR_REAL = { feeRt: 0.10, entrySlip: 0.05, stopSlip: 0.20 };
const FR_STRESS = { feeRt: 0.10, entrySlip: 0.15, stopSlip: 0.45 };

const TP_WIN = {
  flatEnabled: true, flatWindowMin: 240, flatBandPct: 2.0, flatMinElapsedMin: 120, flatMinProfitPct: 2.0,
  nearTpEnabled: true, nearTp2Frac: 0.80, bouncePct: 3.0, nearTpConfirmBars: 1, nearTpScope: 'POST_TP1'
};
const SL_ORIG = { decayEnabled: true, decayWindowMin: 180, decayMaxMfePct: 3.0, decayMaxPnlPct: -2.0, decayPartialFrac: 0.5 };
const SL_SNIPER = { spikeEnabled: true, spikeWindowMin: 30, spikeLossPct: 5.0, decayEnabled: true, decayWindowMin: 240, decayMaxMfePct: 2.0, decayMaxPnlPct: -1.0, decayPartialFrac: 0.5 };
const SL_SNIPER_NOSPK = { decayEnabled: true, decayWindowMin: 240, decayMaxMfePct: 2.0, decayMaxPnlPct: -1.0, decayPartialFrac: 0.5 };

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
function applyUnifiedCooldown(events, cdHours = 12) {
  const out = [], lastBySym = new Map();
  for (const e of [...events].sort((a, b) => a.entryTs - b.entryTs || a.prio - b.prio)) {
    if (e.entryTs >= (lastBySym.get(e.sym) || 0)) {
      out.push(e);
      lastBySym.set(e.sym, e.entryTs + cdHours * HOUR_MS);
    }
  }
  return out;
}
function pfOf(arr, k) {
  if (!arr.length) return 0;
  const gw = arr.filter((x) => x[k].net > 0).reduce((s, x) => s + x[k].net, 0);
  const gl = Math.abs(arr.filter((x) => x[k].net <= 0).reduce((s, x) => s + x[k].net, 0));
  return gl > 0 ? gw / gl : (gw > 0 ? 99 : 0);
}
function simWallet(trades, k, { lev = 3, riskPct = 10, maxMarginFrac = 0.33, maxOpen = 4, startEq = 1000 } = {}) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = startEq, peak = startEq, dd = 0, liqs = 0, wins = 0;
  const open = [];
  const liqLossPct = 100 / lev - 0.5;
  for (const t of sorted) {
    for (let i = open.length - 1; i >= 0; i--) {
      if (open[i].exitTs <= t.entryTs) {
        eq += open[i].pnl; if (eq > peak) peak = eq;
        const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
        open.splice(i, 1);
      }
    }
    if (open.length >= maxOpen || eq < 100) continue;
    const slFrac = Math.max(0.02, Math.abs(t.slDistPct) / 100);
    const margin = Math.min(eq * maxMarginFrac, (eq * (riskPct / 100)) / (slFrac * lev));
    const isLiq = t.maePct >= liqLossPct;
    const pnl = isLiq ? -margin : margin * lev * (t[k].net / 100);
    if (isLiq) liqs++;
    if (t[k].net > 0) wins++;
    open.push({ exitTs: t[k].exitTs, pnl });
  }
  for (const o of open) {
    eq += o.pnl; if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
  }
  return { endEq: eq, netUsd: eq - startEq, roi: ((eq - startEq) / startEq) * 100, dd, liqs, n: sorted.length, wr: sorted.length ? (wins / sorted.length) * 100 : 0 };
}

const VAULTS = [
  { group: '12M', label: 'H2_2025', dir: '/tmp/token_scanner_2025_h2', rosterFile: 'roster_h2_2025.json', mode: 'month', subList: ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], isGzip: true },
  { group: '12M', label: 'H1_2026', dir: '/tmp/token_scanner_2026_h1', rosterFile: 'roster_h1.json', mode: 'month', subList: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], isGzip: true },
  { group: 'OOS', label: 'Q3_2026', dir: '/tmp/token_scanner_90d_oos', rosterFile: 'roster_oos.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], isGzip: false },
  { group: 'OOS', label: 'Q4_2026', dir: '/tmp/token_scanner_90d', rosterFile: 'roster_90d.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], isGzip: false }
];

async function main() {
  const t0 = Date.now();
  const pool = [];
  let maxEndTs = 0;

  for (const v of VAULTS) {
    const roster = JSON.parse(await fs.readFile(path.join(v.dir, v.rosterFile), 'utf8'));
    if ((roster.endTs || 0) > maxEndTs) maxEndTs = roster.endTs;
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
          if (chg24 < 10) continue;
          let peak24 = -Infinity;
          for (let j = i - 95; j <= i; j++) if (k15[j][2] > peak24) peak24 = k15[j][2];
          if (((peak24 - b[4]) / peak24) * 100 >= 5 && ((peak24 - k15[i - 1][4]) / peak24) * 100 < 5) {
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
          const fp = fundRate * 100;
          if (!(fp < 0 && fp > -0.05)) continue;
          const hi = sc.hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
          if (hi === undefined || hi < 25) continue;
          const kr = computeKrutonsMetrics(sc.hBars.slice(Math.max(0, hi - 210), hi + 1), { isHourly: true, fundingRate: fundRate });
          if (!kr.ready || kr.volScore < 70 || kr.overboughtMR < 60) continue;

          const entryIdx = idx0 + 15;
          const entryRef = perp1m[entryIdx][1];
          const sl005 = c.peak24 * 1.005;
          const slDistPct = ((sl005 - entryRef) / entryRef) * 100;

          const snipR   = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...TP_WIN, maxHoldMin: 1440 }, slOptions: SL_SNIPER });
          const snipS   = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { ...TP_WIN, maxHoldMin: 1440 }, slOptions: SL_SNIPER });
          const noSpkR  = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...TP_WIN, maxHoldMin: 1440 }, slOptions: SL_SNIPER_NOSPK });
          const noSpkS  = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { ...TP_WIN, maxHoldMin: 1440 }, slOptions: SL_SNIPER_NOSPK });
          const origR   = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...TP_WIN, maxHoldMin: 720 }, slOptions: SL_ORIG });
          const origS   = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 18, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { ...TP_WIN, maxHoldMin: 720 }, slOptions: SL_ORIG });

          let maePct = 0;
          for (let j = entryIdx; j < perp1m.length && perp1m[j][0] <= snipR.exitTs; j++) {
            const adv = ((perp1m[j][2] - entryRef) / entryRef) * 100;
            if (adv > maePct) maePct = adv;
          }

          pool.push({
            group: v.group, vault: v.label, sym, entryTs: perp1m[entryIdx][0],
            chg24: c.chg24, ob: kr.overboughtMR, vol: kr.volScore, mom: kr.momScore,
            slDistPct, maePct,
            snipR, snipS, noSpkR, noSpkS, origR, origS
          });
        }
      }
    }
  }

  const isOrig = (x) => x.chg24 >= 15 && x.ob >= 70 && x.vol >= 70;
  const isV2P  = (x) => x.chg24 >= 12 && x.ob >= 60 && x.vol >= 80 && x.mom < 95;
  const isV2M  = (x) => x.chg24 >= 10 && x.ob >= 60 && x.vol >= 80 && x.mom < 95;

  const buildUnified = (includeOrig, sniperPred, rk, sk) => {
    const out = [];
    for (const vl of ['H2_2025','H1_2026','Q3_2026','Q4_2026']) {
      const sub = [];
      for (const x of pool) {
        if (x.vault !== vl) continue;
        const o = includeOrig && isOrig(x);
        const s = sniperPred(x);
        if (!o && !s) continue;
        sub.push({
          group: x.group, vault: x.vault, sym: x.sym, entryTs: x.entryTs,
          slDistPct: x.slDistPct, maePct: x.maePct, prio: o ? 1 : 2,
          r: o ? x.origR : x[rk],
          s: o ? x.origS : x[sk]
        });
      }
      out.push(...applyUnifiedCooldown(sub, 12));
    }
    return out;
  };

  const SWEET = { lev: 3, riskPct: 10, maxMarginFrac: 0.33, maxOpen: 4 };
  const CTRL  = { lev: 3, riskPct: 5,  maxMarginFrac: 0.25, maxOpen: 4 };

  const d30 = maxEndTs - 30 * 86_400_000;
  const d7  = maxEndTs - 7 * 86_400_000;

  const report = (lbl, trades, sizing) => {
    const m12 = trades.filter((x) => x.group === '12M');
    const oos = trades.filter((x) => x.group === 'OOS');
    const t30 = trades.filter((x) => x.entryTs >= d30);
    const t7  = trades.filter((x) => x.entryTs >= d7);
    const w18 = simWallet(trades, 'r', sizing), w18S = simWallet(trades, 's', sizing);
    const w12 = simWallet(m12, 'r', sizing);
    const wO  = simWallet(oos, 'r', sizing), wOS = simWallet(oos, 's', sizing);
    const w30 = simWallet(t30, 'r', sizing);
    const w7  = simWallet(t7, 'r', sizing);
    const pfs = ['H2_2025','H1_2026','Q3_2026','Q4_2026'].map((vl) => pfOf(trades.filter((x) => x.vault === vl), 'r').toFixed(2)).join(' ');
    console.log(
      `  ${lbl.padEnd(32)} | n=${String(trades.length).padStart(3)} WR:${w18.wr.toFixed(1)}% PF:${pfOf(trades,'r').toFixed(2)}(S:${pfOf(trades,'s').toFixed(2)}) | ` +
      `18M: $${w18.endEq.toFixed(0).padStart(6)} (+${w18.roi.toFixed(0)}%, S:+${w18S.roi.toFixed(0)}%) DD:${w18.dd.toFixed(1)}% Liq:${w18.liqs} | ` +
      `12M:+${w12.roi.toFixed(0)}% | OOS:+${wO.roi.toFixed(0)}%(S:+${wOS.roi.toFixed(0)}%, DD:${wO.dd.toFixed(1)}%) | 30d:+${w30.roi.toFixed(0)}% 7d:+${w7.roi.toFixed(0)}% | [${pfs}]`
    );
  };

  console.log(`=== SNIPER v2 BACKTEST @ 3x | 10% RISK | 33% CAP (Start $1,000, ${((Date.now()-t0)/1000).toFixed(1)}s) ===`);
  console.log('  Periods: [H2\'25 H1\'26 Q3\'26 Q4\'26]\n');

  const v2p      = buildUnified(false, isV2P, 'snipR',  'snipS');
  const v2pNoSpk = buildUnified(false, isV2P, 'noSpkR', 'noSpkS');
  const v2m      = buildUnified(false, isV2M, 'snipR',  'snipS');
  const v2mNoSpk = buildUnified(false, isV2M, 'noSpkR', 'noSpkS');
  const uOrigV2P = buildUnified(true,  isV2P, 'snipR',  'snipS');
  const uOrigV2M = buildUnified(true,  isV2M, 'snipR',  'snipS');

  console.log('--- CONTROL (3x | 5% risk | 25% cap) ---');
  report('SNIPER v2 PREC (5%/25%)',      v2p,      CTRL);
  report('SNIPER v2 MAXP (5%/25%)',      v2m,      CTRL);
  report('ORIG + v2 PREC (5%/25%)',      uOrigV2P, CTRL);
  report('ORIG + v2 MAXP (5%/25%)',      uOrigV2M, CTRL);

  console.log('\n--- SWEET SPOT (3x | 10% risk | 33% cap) ---');
  report('SNIPER v2 PREC (+SPK)',        v2p,      SWEET);
  report('SNIPER v2 PREC (no SPK)',      v2pNoSpk, SWEET);
  report('SNIPER v2 MAXP (+SPK)',        v2m,      SWEET);
  report('SNIPER v2 MAXP (no SPK)',      v2mNoSpk, SWEET);
  report('ORIG + v2 PREC (unified)',     uOrigV2P, SWEET);
  report('ORIG + v2 MAXP (unified)',     uOrigV2M, SWEET);

  // Print monthly breakdown for winner (SNIPER v2 MAXP @ SWEET SPOT)
  console.log('\n--- MONTHLY EQUITY LOG: SNIPER v2 MAXP (+10, OB>=60, v>=80, m<95) @ 3x | 10% | 33% ---');
  const months = [...new Set(v2m.map((x) => new Date(x.entryTs).toISOString().slice(0, 7)))].sort();
  let greenMo = 0;
  for (const m of months) {
    const sub = v2m.filter((x) => new Date(x.entryTs).toISOString().slice(0, 7) === m);
    const w = simWallet(sub, 'r', SWEET);
    if (w.roi > 0) greenMo++;
    console.log(`  ${m} | ${String(sub.length).padStart(2)} tr | WR:${w.wr.toFixed(0).padStart(3)}% | ${w.roi>=0?'+':''}${w.roi.toFixed(1).padStart(6)}% | DD:${w.dd.toFixed(1)}%`);
  }
  console.log(`  Green months: ${greenMo}/${months.length}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
