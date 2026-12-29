/**
 * FLEXIBLE SNIPER v2 — How to unlock MORE trades WITHOUT loosening its core accuracy gates!
 *
 * Core Sniper v2 gates STAY LOCKED:
 *   - OB >= 60, volScore >= 80, momScore < 95, fund in (-0.05%, 0%)
 *   - PeakSL +0.5%, TP1 -8% / TP2 -22% / 24h hold, TP_WIN + SL_SNIPER
 *   - Sizing: 3x lev | 10% risk | 33% margin cap | max 4 open | $1,000 start
 *
 * Tests 5 orthogonal FEEDER expansions (one at a time + clean combos):
 *   1. Cooldown:            12h [base], 8h, 6h, 4h
 *   2. Peak-drop threshold: -5% [base], -4%, -3.5%, -6%, (-4% OR -6% w/ CD)
 *   3. Pump lookback:       24h [base], 12h (+10% in 12h), 6h (+8% in 6h), 48h (+12% in 48h)
 *                           + UNION (12h OR 24h OR 48h!)
 *   4. Confirm hold:        15m [base], 10m
 *   5. Funding floor check: -0.05% [base], -0.06%, -0.08% (sanity check!)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { computeKrutonsMetrics } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/krutonsMetrics.js';
import { simulateTpSlTrade } from '/Users/tenebrisx/Downloads/token-scanner/src/engine/slSystem.js';
import { WALLET_K_CONFIG } from '/Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletK.js';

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
function simWallet(trades, k, startEq = 1000) {
  const sorted = [...trades].sort((a, b) => a.entryTs - b.entryTs);
  let eq = startEq, peak = startEq, dd = 0, liqs = 0, wins = 0;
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
    const margin = Math.min(eq * 0.33, (eq * 0.10) / (slFrac * 3));
    const isLiq = t.maePct >= 32.8;
    const pnl = isLiq ? -margin : margin * 3 * (t[k].net / 100);
    if (isLiq) liqs++;
    if (t[k].net > 0) wins++;
    open.push({ exitTs: t[k].exitTs, pnl });
  }
  for (const o of open) {
    eq += o.pnl; if (eq > peak) peak = eq;
    const d = ((peak - eq) / peak) * 100; if (d > dd) dd = d;
  }
  return { endEq: eq, roi: ((eq - startEq) / startEq) * 100, dd, liqs, wr: sorted.length ? (wins / sorted.length) * 100 : 0 };
}

const VAULTS = [
  { group: '12M', label: 'H2_2025', dir: '/tmp/token_scanner_2025_h2', rosterFile: 'roster_h2_2025.json', mode: 'month', subList: ['2025-07','2025-08','2025-09','2025-10','2025-11','2025-12'], isGzip: true },
  { group: '12M', label: 'H1_2026', dir: '/tmp/token_scanner_2026_h1', rosterFile: 'roster_h1.json', mode: 'month', subList: ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06'], isGzip: true },
  { group: 'OOS', label: 'Q3_2026', dir: '/tmp/token_scanner_90d_oos', rosterFile: 'roster_oos.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_1m',sub:'c1'},{ck:'1',chunkDir:'chunks_1m',sub:'c2'},{ck:'2',chunkDir:'chunks_1m',sub:'c3'}], isGzip: false },
  { group: 'OOS', label: 'Q4_2026', dir: '/tmp/token_scanner_90d', rosterFile: 'roster_90d.json', mode: 'chunk', subList: [{ck:'0',chunkDir:'chunks_v2',sub:'c1'},{ck:'1',chunkDir:'chunks_v2',sub:'c2'},{ck:'2',chunkDir:'chunks_v2',sub:'c3'}], isGzip: false }
];

function peakOver(k15, idx, bars) {
  let pk = -Infinity;
  for (let j = Math.max(0, idx - bars + 1); j <= idx; j++) if (k15[j][2] > pk) pk = k15[j][2];
  return pk;
}

async function main() {
  const t0 = Date.now();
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
        for (let i = 195; i < k15.length - 60; i++) {
          const b = k15[i], ts = b[0];
          if (ts < cStart || ts > cEnd || !roster.rosterByTime[ts]?.includes(sym)) continue;

          const c6  = ((b[4] - k15[i - 24][4]) / k15[i - 24][4]) * 100;
          const c12 = ((b[4] - k15[i - 48][4]) / k15[i - 48][4]) * 100;
          const c24 = ((b[4] - k15[i - 96][4]) / k15[i - 96][4]) * 100;
          const c48 = ((b[4] - k15[i - 192][4]) / k15[i - 192][4]) * 100;

          if (c6 < 8 && c12 < 10 && c24 < 10 && c48 < 12) continue;

          const pk12 = peakOver(k15, i, 48);
          const pk24 = peakOver(k15, i, 96);
          const pk48 = peakOver(k15, i, 192);

          const dd24 = ((pk24 - b[4]) / pk24) * 100, pdd24 = ((pk24 - k15[i - 1][4]) / pk24) * 100;
          const dd12 = ((pk12 - b[4]) / pk12) * 100, pdd12 = ((pk12 - k15[i - 1][4]) / pk12) * 100;
          const dd48 = ((pk48 - b[4]) / pk48) * 100, pdd48 = ((pk48 - k15[i - 1][4]) / pk48) * 100;

          const flags = {
            b24_35: c24 >= 10 && dd24 >= 3.5 && pdd24 < 3.5,
            b24_4:  c24 >= 10 && dd24 >= 4.0 && pdd24 < 4.0,
            b24_5:  c24 >= 10 && dd24 >= 5.0 && pdd24 < 5.0,
            b24_6:  c24 >= 10 && dd24 >= 6.0 && pdd24 < 6.0,
            b6_5:   c6 >= 8   && dd12 >= 5.0 && pdd12 < 5.0,
            b12_5:  c12 >= 10 && dd12 >= 5.0 && pdd12 < 5.0,
            b48_5:  c48 >= 12 && dd48 >= 5.0 && pdd48 < 5.0
          };
          if (!Object.values(flags).some(Boolean)) continue;

          if (!cands.has(sym)) cands.set(sym, []);
          cands.get(sym).push({ ts, closeTs: ts + BAR15_MS, pk12, pk24, pk48, flags });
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

          const fundRate = getLatestFunding(sc.fund, c.ts);
          const fp = fundRate * 100;
          if (!(fp < 0 && fp > -0.08)) continue; // keep wider than -0.05 only to sanity-check!

          const hi = sc.hIdx.get(Math.floor(c.ts / HOUR_MS) * HOUR_MS - HOUR_MS);
          if (hi === undefined || hi < 25) continue;
          const kr = computeKrutonsMetrics(sc.hBars.slice(Math.max(0, hi - 210), hi + 1), { isHourly: true, fundingRate: fundRate });
          // LOCKED CORE SNIPER v2 ACCURACY GATES!
          if (!kr.ready || kr.overboughtMR < 60 || kr.volScore < 80 || kr.momScore >= 95) continue;

          const p10 = perp1m[idx0 + 9]?.[4];
          const p15 = perp1m[idx0 + 14]?.[4];
          if (!p15) continue;

          const entry15 = idx0 + 15;
          const entry10 = idx0 + 10;
          const ref15 = perp1m[entry15][1];
          const ref10 = perp1m[entry10][1];

          const usePeak = (c.flags.b48_5 && !c.flags.b24_5 && !c.flags.b12_5) ? c.pk48
            : (c.flags.b24_5 || c.flags.b24_4 || c.flags.b24_35 || c.flags.b24_6) ? c.pk24
            : c.pk12;
          const sl005 = usePeak * 1.005;
          const slDistPct = ((sl005 - ref15) / ref15) * 100;
          if (!(slDistPct > 0)) continue;

          const r = simulateTpSlTrade({ bars1m: perp1m, startIdx: entry15, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, atrPct: kr.atrPct, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 1440 }, slOptions: WALLET_K_CONFIG.slSniper });
          const s = simulateTpSlTrade({ bars1m: perp1m, startIdx: entry15, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, atrPct: kr.atrPct, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 1440 }, slOptions: WALLET_K_CONFIG.slSniper });
          const r10 = simulateTpSlTrade({ bars1m: perp1m, startIdx: entry10, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, atrPct: kr.atrPct, fundingMap: sc.fMap, friction: FR_REAL, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 1440 }, slOptions: WALLET_K_CONFIG.slSniper });
          const s10 = simulateTpSlTrade({ bars1m: perp1m, startIdx: entry10, side: 'SHORT', slPrice: sl005, tp1Pct: 8, tp2Pct: 22, atrPct: kr.atrPct, fundingMap: sc.fMap, friction: FR_STRESS, tpOptions: { ...WALLET_K_CONFIG.tpWin, maxHoldMin: 1440 }, slOptions: WALLET_K_CONFIG.slSniper });

          let maePct = 0;
          for (let j = entry15; j < perp1m.length && perp1m[j][0] <= r.exitTs; j++) {
            const adv = ((perp1m[j][2] - ref15) / ref15) * 100;
            if (adv > maePct) maePct = adv;
          }

          pool.push({
            group: v.group, vault: v.label, sym, entryTs: perp1m[entry15][0],
            fundPct: fp, slDistPct, slDist10: ((sl005 - ref10) / ref10) * 100, maePct,
            flags: c.flags,
            held10_24_5: ((c.pk24 - p10) / c.pk24) * 100 >= 5,
            held15_24_35: ((c.pk24 - p15) / c.pk24) * 100 >= 3.5,
            held15_24_4: ((c.pk24 - p15) / c.pk24) * 100 >= 4.0,
            held15_24_5: ((c.pk24 - p15) / c.pk24) * 100 >= 5.0,
            held15_24_6: ((c.pk24 - p15) / c.pk24) * 100 >= 6.0,
            held15_12_5: ((c.pk12 - p15) / c.pk12) * 100 >= 5.0,
            held15_48_5: ((c.pk48 - p15) / c.pk48) * 100 >= 5.0,
            r, s, r10, s10
          });
        }
      }
    }
  }

  const show = (lbl, pred, cdHours = 12, use10m = false) => {
    const byV = ['H2_2025','H1_2026','Q3_2026','Q4_2026'].map((vl) => {
      const sub = pool.filter((x) => x.vault === vl && pred(x)).map((x) => use10m ? { ...x, r: x.r10, s: x.s10, slDistPct: x.slDist10 } : x);
      return applyCooldown(sub, cdHours);
    });
    const all = byV.flat();
    if (!all.length) return console.log(`  ${lbl.padEnd(32)} | n=  0`);
    const is = [...byV[0], ...byV[1]], oos = [...byV[2], ...byV[3]];
    const w18 = simWallet(all, 'r'), w18S = simWallet(all, 's');
    const wO = simWallet(oos, 'r'), wOS = simWallet(oos, 's');
    const pfs = byV.map((s) => pfOf(s, 'r').toFixed(2)).join(' ');
    console.log(
      `  ${lbl.padEnd(32)} | n=${String(all.length).padStart(3)} (${(all.length/18).toFixed(1)}/m) | WR:${w18.wr.toFixed(1)}% PF:${pfOf(all,'r').toFixed(2)}(S:${pfOf(all,'s').toFixed(2)}) | OOS: PF ${pfOf(oos,'r').toFixed(2)} +${wO.roi.toFixed(0)}%(S:+${wOS.roi.toFixed(0)}%, DD:${wO.dd.toFixed(1)}%) | 18M: $${w18.endEq.toFixed(0).padStart(6)} DD:${w18.dd.toFixed(1)}% | [${pfs}]`
    );
  };

  const baseFund = (x) => x.fundPct > -0.05;
  const basePred = (x) => baseFund(x) && x.flags.b24_5 && x.held15_24_5;

  console.log(`=== FLEXIBLE SNIPER v2 EXPANSION (Core Gates LOCKED: OB>=60, vol>=80, mom<95) | ${((Date.now()-t0)/1000).toFixed(1)}s ===`);
  console.log(`  Sizing: 3x lev | 10% risk | 33% cap | Start $1,000 | [H2'25 H1'26 Q3'26 Q4'26]\n`);

  show('BASE (24h, -5%, 15m, 12h CD)',      basePred, 12);
  console.log('  -- 1. Cooldown (exact same trades, allow re-entry) --');
  show('8h cooldown',                        basePred, 8);
  show('6h cooldown',                        basePred, 6);
  show('4h cooldown',                        basePred, 4);
  console.log('  -- 2. Peak-drop threshold (exact same Sniper gates) --');
  show('drop -3.5% (12h CD)',                (x) => baseFund(x) && x.flags.b24_35 && x.held15_24_35, 12);
  show('drop -4.0% (12h CD)',                (x) => baseFund(x) && x.flags.b24_4  && x.held15_24_4,  12);
  show('drop -6.0% (12h CD)',                (x) => baseFund(x) && x.flags.b24_6  && x.held15_24_6,  12);
  show('UNION (-4% OR -5%) (12h CD)',        (x) => baseFund(x) && ((x.flags.b24_4 && x.held15_24_4) || (x.flags.b24_5 && x.held15_24_5)), 12);
  console.log('  -- 3. Multi-horizon pump lookback (6h / 12h / 48h!) --');
  show('6h pump (+8% in 6h, -5%)',           (x) => baseFund(x) && x.flags.b6_5  && x.held15_12_5, 12);
  show('12h pump (+10% in 12h, -5%)',        (x) => baseFund(x) && x.flags.b12_5 && x.held15_12_5, 12);
  show('48h pump (+12% in 48h, -5%)',        (x) => baseFund(x) && x.flags.b48_5 && x.held15_48_5, 12);
  show('UNION (12h OR 24h) (-5%, 12h CD)',   (x) => baseFund(x) && ((x.flags.b12_5 && x.held15_12_5) || (x.flags.b24_5 && x.held15_24_5)), 12);
  show('UNION (12h|24h|48h) (-5%, 12h CD)',  (x) => baseFund(x) && ((x.flags.b12_5 && x.held15_12_5) || (x.flags.b24_5 && x.held15_24_5) || (x.flags.b48_5 && x.held15_48_5)), 12);
  console.log('  -- 4. Confirm hold time --');
  show('10m hold (24h, -5%, 12h CD)',        (x) => baseFund(x) && x.flags.b24_5 && x.held10_24_5, 12, true);
  console.log('  -- 5. Funding floor sanity check --');
  show('fund (-0.06% .. 0%)',                (x) => x.fundPct > -0.06 && x.flags.b24_5 && x.held15_24_5, 12);
  show('fund (-0.08% .. 0%)',                (x) => x.fundPct > -0.08 && x.flags.b24_5 && x.held15_24_5, 12);
  console.log('  -- 6. Clean Best Combos (more trades + high accuracy!) --');
  show('COMBO A: 12h|24h|48h + 6h CD',       (x) => baseFund(x) && ((x.flags.b12_5 && x.held15_12_5) || (x.flags.b24_5 && x.held15_24_5) || (x.flags.b48_5 && x.held15_48_5)), 6);
  show('COMBO B: 24h -4%|-5% + 6h CD',       (x) => baseFund(x) && ((x.flags.b24_4 && x.held15_24_4) || (x.flags.b24_5 && x.held15_24_5)), 6);
  show('COMBO C: 12h|24h -4%|-5% + 6h CD',   (x) => baseFund(x) && ((x.flags.b12_5 && x.held15_12_5) || (x.flags.b24_4 && x.held15_24_4) || (x.flags.b24_5 && x.held15_24_5)), 6);
  show('COMBO D: 6h|12h|24h|48h + 6h CD',    (x) => baseFund(x) && ((x.flags.b6_5 && x.held15_12_5) || (x.flags.b12_5 && x.held15_12_5) || (x.flags.b24_5 && x.held15_24_5) || (x.flags.b48_5 && x.held15_48_5)), 6);
  show('COMBO E: ALL (-4%/-5%, 6-48h, 6h)',  (x) => baseFund(x) && ((x.flags.b6_5 && x.held15_12_5) || (x.flags.b12_5 && x.held15_12_5) || (x.flags.b24_4 && x.held15_24_4) || (x.flags.b24_5 && x.held15_24_5) || (x.flags.b48_5 && x.held15_48_5)), 6);
}

main().catch((e) => { console.error(e); process.exit(1); });
