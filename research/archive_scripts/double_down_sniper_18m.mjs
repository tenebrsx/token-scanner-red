/**
 * DOUBLE DOWN ON SNIPER — 18-MONTH (H2'25 + H1'26 + blind Q3'26 + blind Q4'26) Study
 *
 * Part 1: One-lever-at-a-time gate sweep around SNIPER base to check if we can
 *         open MORE high-quality Sniper trades smoothly without breaking blind OOS!
 *   - chg24:    8, 10, 12 [base], 15
 *   - momScore: <85, <90 [base], <95, <98
 *   - OB:       >=50, >=55, >=60 [base], >=65, >=70
 *   - volScore: >=60, >=65, >=70 [base], >=75, >=80
 *   - dropThr:  4%, 5% [base], 6%
 *   - cooldown: 6h, 12h [base]
 *
 * Part 2: Sizing / Leverage curve on SNIPER (+TP+SL vs base exits) showing
 *         exact $1,000 -> End Equity, Stress Profit, and Max Drawdown across 12M, 6M blind, and 18M!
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
const SL_SNIPER_WIN = {
  spikeEnabled: true, spikeWindowMin: 30, spikeLossPct: 5.0, spikeConfirmBars: 1,
  decayEnabled: true, decayWindowMin: 240, decayMaxMfePct: 2.0, decayMaxPnlPct: -1.0, decayPartialFrac: 0.5
};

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
  const out = [], lastBySym = new Map();
  for (const e of [...events].sort((a, b) => a.entryTs - b.entryTs)) {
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
function simSizing(trades, k, { riskPct = 5, maxMarginFrac = 0.25, lev = 3, maxOpen = 4, startEq = 1000 } = {}) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = startEq, peak = startEq, dd = 0, liqs = 0;
  const open = [];
  const liqLossPct = -(100 / lev - 0.5); // rough cross/iso liq floor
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
    const netPct = t[k].net;
    const effLiq = t.maePct >= Math.abs(liqLossPct);
    const pnl = effLiq ? -margin : margin * lev * (netPct / 100);
    if (effLiq) liqs++;
    open.push({ exitTs: t[k].exitTs, pnl });
  }
  for (const o of open) {
    eq += o.pnl; if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
  }
  return { endEq: eq, netUsd: eq - startEq, roi: ((eq - startEq) / startEq) * 100, dd, liqs };
}

const VAULTS = [
  { group: '12M', label: 'H2_2025', dir: '/tmp/token_scanner_2025_h2', rosterFile: 'roster_h2_2025.json', mode: 'month', subList: ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], isGzip: true },
  { group: '12M', label: 'H1_2026', dir: '/tmp/token_scanner_2026_h1', rosterFile: 'roster_h1.json', mode: 'month', subList: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], isGzip: true },
  { group: 'OOS', label: 'Q3_2026', dir: '/tmp/token_scanner_90d_oos', rosterFile: 'roster_oos.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], isGzip: false },
  { group: 'OOS', label: 'Q4_2026', dir: '/tmp/token_scanner_90d', rosterFile: 'roster_90d.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], isGzip: false }
];

async function collectWidePool() {
  const pool = [];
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
          if (chg24 < 8) continue;
          let peak24 = -Infinity;
          for (let j = i - 95; j <= i; j++) if (k15[j][2] > peak24) peak24 = k15[j][2];
          const dd = ((peak24 - b[4]) / peak24) * 100;
          const pdd = ((peak24 - k15[i - 1][4]) / peak24) * 100;
          for (const d of [4, 5, 6]) {
            if (dd >= d && pdd < d) {
              if (!cands.has(sym)) cands.set(sym, []);
              cands.get(sym).push({ ts, closeTs: ts + BAR15_MS, dropThr: d, peak24, chg24 });
            }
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
          if (!p15 || ((c.peak24 - p15) / c.peak24) * 100 < c.dropThr) continue;
          const fundRate = getLatestFunding(sc.fund, c.ts);
          const fp = fundRate * 100;
          if (!(fp < 0 && fp > -0.05)) continue;
          const hi = sc.hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
          if (hi === undefined || hi < 25) continue;
          const kr = computeKrutonsMetrics(sc.hBars.slice(Math.max(0, hi - 210), hi + 1), { isHourly: true, fundingRate: fundRate });
          if (!kr.ready || kr.overboughtMR < 50 || kr.volScore < 60 || kr.momScore >= 98) continue;

          const entryIdx = idx0 + 15;
          const entryRef = perp1m[entryIdx][1];
          const sl005 = c.peak24 * 1.005;
          const slDistPct = ((sl005 - entryRef) / entryRef) * 100;
          const optR = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...TP_WIN, maxHoldMin: 1440 }, slOptions: SL_SNIPER_WIN });
          const optS = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { ...TP_WIN, maxHoldMin: 1440 }, slOptions: SL_SNIPER_WIN });
          const baseR = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { maxHoldMin: 1440 }, slOptions: {} });
          const baseS = simulateTpSlTrade({ bars1m: perp1m, startIdx: entryIdx, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { maxHoldMin: 1440 }, slOptions: {} });

          // Track rough MAE before exit (for liquidation check at higher leverage!)
          let maePct = 0;
          for (let j = entryIdx; j < perp1m.length && perp1m[j][0] <= optR.exitTs; j++) {
            const adv = ((perp1m[j][2] - entryRef) / entryRef) * 100;
            if (adv > maePct) maePct = adv;
          }

          pool.push({
            group: v.group, vault: v.label, sym, entryTs: perp1m[entryIdx][0],
            dropThr: c.dropThr, chg24: c.chg24, ob: kr.overboughtMR, vol: kr.volScore, mom: kr.momScore,
            slDistPct, maePct, optR, optS, baseR, baseS
          });
        }
      }
    }
  }
  return pool;
}

function showGate(lbl, pool, pred, cdHours = 12) {
  const byVault = ['H2_2025','H1_2026','Q3_2026','Q4_2026'].map((vl) => applyCooldown(pool.filter((x) => x.vault === vl && pred(x)), cdHours));
  const all = byVault.flat();
  if (!all.length) return console.log(`  ${lbl.padEnd(28)} | n=  0`);
  const wr = (all.filter((x) => x.optR.net > 0).length / all.length) * 100;
  const is = [...byVault[0], ...byVault[1]], oos = [...byVault[2], ...byVault[3]];
  const p = simSizing(all, 'optR'), pS = simSizing(all, 'optS');
  const pfs = byVault.map((s) => pfOf(s, 'optR').toFixed(2)).join(' ');
  console.log(
    `  ${lbl.padEnd(28)} | n=${String(all.length).padStart(3)} | WR:${wr.toFixed(1)}% PF:${pfOf(all,'optR').toFixed(2)}(S:${pfOf(all,'optS').toFixed(2)}) | IS:${pfOf(is,'optR').toFixed(2)} OOS:${pfOf(oos,'optR').toFixed(2)} | 18M:${p.roi>=0?'+':''}${p.roi.toFixed(0)}%(S:${pS.roi>=0?'+':''}${pS.roi.toFixed(0)}%) DD:${p.dd.toFixed(1)}% | [${pfs}]`
  );
}

async function main() {
  const t0 = Date.now();
  const pool = await collectWidePool();
  const base = (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 60 && x.vol >= 70 && x.mom < 90;

  console.log(`=== PART 1: CAN WE EXPAND SNIPER SMOOTHLY? (${((Date.now()-t0)/1000).toFixed(1)}s) | [H2'25 H1'26 Q3'26 Q4'26] ===`);
  showGate('SNIPER BASE (+12,OB60,v70,m<90)', pool, base, 12);
  console.log('  -- 24h gain --');
  showGate('chg24 >= +8%',  pool, (x) => x.dropThr === 5 && x.chg24 >= 8  && x.ob >= 60 && x.vol >= 70 && x.mom < 90, 12);
  showGate('chg24 >= +10%', pool, (x) => x.dropThr === 5 && x.chg24 >= 10 && x.ob >= 60 && x.vol >= 70 && x.mom < 90, 12);
  showGate('chg24 >= +15%', pool, (x) => x.dropThr === 5 && x.chg24 >= 15 && x.ob >= 60 && x.vol >= 70 && x.mom < 90, 12);
  console.log('  -- momScore cap --');
  showGate('mom < 85',      pool, (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 60 && x.vol >= 70 && x.mom < 85, 12);
  showGate('mom < 95',      pool, (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 60 && x.vol >= 70 && x.mom < 95, 12);
  showGate('mom < 98',      pool, (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 60 && x.vol >= 70 && x.mom < 98, 12);
  console.log('  -- OB threshold --');
  showGate('OB >= 50',      pool, (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 50 && x.vol >= 70 && x.mom < 90, 12);
  showGate('OB >= 55',      pool, (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 55 && x.vol >= 70 && x.mom < 90, 12);
  showGate('OB >= 65',      pool, (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 65 && x.vol >= 70 && x.mom < 90, 12);
  showGate('OB >= 70',      pool, (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 70 && x.vol >= 70 && x.mom < 90, 12);
  console.log('  -- volScore threshold --');
  showGate('vol >= 60',     pool, (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 60 && x.vol >= 60 && x.mom < 90, 12);
  showGate('vol >= 65',     pool, (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 60 && x.vol >= 65 && x.mom < 90, 12);
  showGate('vol >= 75',     pool, (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 60 && x.vol >= 75 && x.mom < 90, 12);
  showGate('vol >= 80',     pool, (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 60 && x.vol >= 80 && x.mom < 90, 12);
  console.log('  -- peak drop & cooldown --');
  showGate('drop -4% (12h CD)', pool, (x) => x.dropThr === 4 && x.chg24 >= 12 && x.ob >= 60 && x.vol >= 70 && x.mom < 90, 12);
  showGate('drop -6% (12h CD)', pool, (x) => x.dropThr === 6 && x.chg24 >= 12 && x.ob >= 60 && x.vol >= 70 && x.mom < 90, 12);
  showGate('6h cooldown',       pool, base, 6);
  console.log('  -- Top Expansion Combos --');
  showGate('chg>=8 + OB>=55 + m<90',    pool, (x) => x.dropThr === 5 && x.chg24 >= 8  && x.ob >= 55 && x.vol >= 70 && x.mom < 90, 12);
  showGate('chg>=10 + OB>=55 + m<90',   pool, (x) => x.dropThr === 5 && x.chg24 >= 10 && x.ob >= 55 && x.vol >= 70 && x.mom < 90, 12);
  showGate('chg>=10 + v>=80 + m<95',    pool, (x) => x.dropThr === 5 && x.chg24 >= 10 && x.ob >= 60 && x.vol >= 80 && x.mom < 95, 12);
  showGate('chg>=12 + v>=80 + m<95',    pool, (x) => x.dropThr === 5 && x.chg24 >= 12 && x.ob >= 60 && x.vol >= 80 && x.mom < 95, 12);
  showGate('drop-4 + chg>=10 + v>=70',  pool, (x) => x.dropThr === 4 && x.chg24 >= 10 && x.ob >= 60 && x.vol >= 70 && x.mom < 90, 12);

  // Part 2: Sizing / Leverage curve on SNIPER base (+TP+SL)
  const snipAll = ['H2_2025','H1_2026','Q3_2026','Q4_2026'].flatMap((vl) => applyCooldown(pool.filter((x) => x.vault === vl && base(x)), 12));
  const snip12 = snipAll.filter((x) => x.group === '12M');
  const snipOos = snipAll.filter((x) => x.group === 'OOS');

  console.log(`\n=== PART 2: SIZING / LEVERAGE CURVE — SNIPER BASE (+TP+SL, n=${snipAll.length}) · Start $1,000 ===`);
  const sizings = [
    ['3x | 5% risk | 25% cap [CUR]', { lev: 3, riskPct: 5,   maxMarginFrac: 0.25, maxOpen: 4 }],
    ['3x | 7.5% risk | 33% cap',     { lev: 3, riskPct: 7.5, maxMarginFrac: 0.33, maxOpen: 4 }],
    ['3x | 10% risk | 33% cap',      { lev: 3, riskPct: 10,  maxMarginFrac: 0.33, maxOpen: 4 }],
    ['3x | 10% risk | 50% cap',      { lev: 3, riskPct: 10,  maxMarginFrac: 0.50, maxOpen: 4 }],
    ['5x | 5% risk | 25% cap',       { lev: 5, riskPct: 5,   maxMarginFrac: 0.25, maxOpen: 4 }],
    ['5x | 7.5% risk | 25% cap',     { lev: 5, riskPct: 7.5, maxMarginFrac: 0.25, maxOpen: 4 }],
    ['5x | 10% risk | 33% cap',      { lev: 5, riskPct: 10,  maxMarginFrac: 0.33, maxOpen: 4 }]
  ];
  for (const [lbl, cfg] of sizings) {
    const s18 = simSizing(snipAll, 'optR', cfg), s18S = simSizing(snipAll, 'optS', cfg);
    const s12 = simSizing(snip12, 'optR', cfg),  sO = simSizing(snipOos, 'optR', cfg);
    console.log(
      `  ${lbl.padEnd(28)} | 18M: $${s18.endEq.toFixed(0).padStart(6)} (+${s18.roi.toFixed(0)}%, S:+${s18S.roi.toFixed(0)}%) DD:${s18.dd.toFixed(1)}% Liq:${s18.liqs} | 12M:+${s12.roi.toFixed(0)}% | OOS:+${sO.roi.toFixed(0)}% (DD:${sO.dd.toFixed(1)}%)`
    );
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
